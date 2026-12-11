<template>
  <section class="page circulation">
    <div class="page-head"><h2>合同材料流转</h2></div>
    <section class="desk-panel" aria-labelledby="intake-title">
      <h3 id="intake-title">收件登记</h3>
      <div class="desk-actions">
        <button class="btn" type="button" @click="input = JSON.stringify(samplePacket, null, 2)">填入示例材料</button>
        <button class="btn" type="button" @click="loadDutySample(0)">填入值班示例 R1</button>
        <button class="btn" type="button" @click="loadDutySample(1)">填入值班示例 R2</button>
        <button class="btn" type="button" @click="loadDutySample(2)">填入值班示例 R3</button>
        <label>从文件选择 <input type="file" accept="application/json,.json" @change="chooseFile" /></label>
      </div>
      <label class="desk-field">材料 JSON
        <textarea v-model="input" rows="5" spellcheck="false" />
      </label>
      <button class="btn primary" type="button" @click="receive">登记材料</button>
    </section>

    <p v-if="message" class="desk-feedback" role="status">{{ message }}</p>
    <section class="desk-panel" aria-labelledby="review-title">
      <h3 id="review-title">审阅记录</h3>
      <label v-if="docket.reviews.length" class="desk-field">合同与版本
        <select v-model="reviewKey" @change="reason = ''; approver = ''">
          <option value="">请选择材料</option>
          <option v-for="review in docket.reviews" :key="packetKey(review.packet)" :value="packetKey(review.packet)">
            {{ packetKey(review.packet) }} · {{ review.state }}
          </option>
        </select>
      </label>
      <p v-else>还没有登记的材料。</p>
      <template v-if="current">
        <p>交付对象 {{ current.packet.counterparty }}</p>
        <p v-if="!isCurrentLatest" class="scope-warning">
          该版本已被新版交阅 {{ current.packet.documentId }}/{{ latestRevisionOfCurrent }} 替代，旧版正文不能再签发。
        </p>
        <div class="desk-columns">
          <section aria-label="经办原件">
            <h4>经办原件</h4>
            <ContractSections :sections="current.packet.sections" show-scope />
          </section>
          <section aria-label="交付预览">
            <h4>交付预览</h4>
            <ContractSections v-if="visibleSections.length" :sections="visibleSections" />
            <p v-else>没有可交付正文。</p>
          </section>
        </div>
        <div class="approval-box" aria-label="对外段落核准">
          <h4>对外段落核准</h4>
          <label class="desk-field">核准人（值班审核人）
            <input v-model="approver" maxlength="60" placeholder="不填则记为值班审核人" />
          </label>
          <table class="data-table scope-table">
            <thead>
              <tr><th>段落</th><th>正文</th><th>核准状态</th><th>操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="section in visibleSections" :key="section.id">
                <td>{{ section.id }}</td>
                <td>{{ section.text }}</td>
                <td>
                  <template v-if="approvalOf(current, section.id)">
                    已核准 · {{ approvalOf(current, section.id)?.approvedBy }}
                    <small>{{ approvalOf(current, section.id)?.approvedAt }}</small>
                  </template>
                  <template v-else>待核准</template>
                </td>
                <td>
                  <button
                    v-if="!approvalOf(current, section.id)"
                    class="btn"
                    type="button"
                    @click="approve(section.id)"
                  >核准该段落</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <template v-if="current.state === '待审阅'">
          <button class="btn primary" type="button" @click="issueCurrent">签发给交付对象</button>
          <label class="desk-field">退回原因 <input v-model="reason" maxlength="1000" /></label>
          <button class="btn" type="button" @click="returnCurrent">退回材料</button>
        </template>
        <p v-else-if="current.reason">退回原因 {{ current.reason }}</p>
      </template>
    </section>

    <section class="desk-panel" aria-labelledby="scope-title">
      <h3 id="scope-title">范围核对</h3>
      <p v-if="docket.reviews.length < 2" class="muted">登记同一合同的两次交阅后，即可对照实际内容建立范围核对。</p>
      <form v-else class="scope-form" @submit.prevent="buildReconciliation">
        <label>旧版交阅
          <select v-model="baseKey" required>
            <option value="">请选择旧版</option>
            <option v-for="review in docket.reviews" :key="'b' + packetKey(review.packet)" :value="packetKey(review.packet)">
              {{ packetKey(review.packet) }}
            </option>
          </select>
        </label>
        <label>新版交阅
          <select v-model="targetKey" required>
            <option value="">请选择新版</option>
            <option v-for="review in docket.reviews" :key="'t' + packetKey(review.packet)" :value="packetKey(review.packet)">
              {{ packetKey(review.packet) }}
            </option>
          </select>
        </label>
        <button class="btn primary" type="submit">建立范围核对</button>
      </form>

      <div v-if="docket.reconciliations.length" class="recon-list">
        <h4>已保存的核对</h4>
        <ul class="reply-list">
          <li v-for="item in docket.reconciliations" :key="item.id">
            <button class="btn link-btn" type="button" @click="openReconciliation(item.id)">
              {{ item.id }} · {{ item.baseKey }} → {{ item.targetKey }}
            </button>
          </li>
        </ul>
      </div>

      <article v-if="activeReconciliation" class="recon-detail" aria-label="核对详情">
        <h4>核对 {{ activeReconciliation.id }}</h4>
        <p v-if="activeUsable" class="scope-ok">本次签发可沿用该核对（目标版本仍是最新交阅）。</p>
        <p v-else class="scope-warning">目标版本已不是最新交阅，该核对不能直接用于本次签发，可转到新版本核对。</p>
        <table class="data-table scope-table">
          <thead>
            <tr><th>段落</th><th>范围变化</th><th>旧版实际对外内容</th><th>新版实际对外内容</th><th>新版核准</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in activeRows" :key="row.id" :class="`scope-${row.kind}`">
              <td>{{ row.id }}</td>
              <td>
                {{ row.kind }}
                <small v-if="row.changed">（正文/格式有变化）</small>
              </td>
              <td>{{ row.base ? `${row.base.text}【${row.base.format}】` : '—' }}</td>
              <td>{{ row.target ? `${row.target.text}【${row.target.format}】` : '—' }}</td>
              <td>
                <template v-if="row.approval">
                  已核准 · {{ row.approval.approvedBy }}
                  <small>{{ row.approval.approvedAt }}</small>
                </template>
                <template v-else-if="row.target">待核准</template>
                <template v-else>不适用</template>
              </td>
            </tr>
          </tbody>
        </table>
        <div class="desk-actions">
          <button class="btn primary" type="button" :disabled="!activeUsable" @click="issueFromActive">按核对结果实发本次交付</button>
          <button class="btn" type="button" @click="issueStaleFromActive">旧签发（按当前核对直接签发）</button>
          <label v-if="convertCandidates.length">
            转到更新的交阅
            <select v-model="convertKey">
              <option value="">请选择新版本</option>
              <option v-for="candidate in convertCandidates" :key="candidate" :value="candidate">{{ candidate }}</option>
            </select>
          </label>
          <button class="btn" type="button" :disabled="!convertKey" @click="convertActive">转核对</button>
        </div>

        <div class="audit-box">
          <h5>核对与交付审计</h5>
          <p>本核对历次对照：</p>
          <ul class="reply-list">
            <li v-for="(turn, index) in activeReconciliation.turns" :key="index">
              {{ turn.baseKey }} → {{ turn.targetKey }}（{{ turn.reconciledAt }}）
            </li>
          </ul>
          <p>由本核对发起的实发：
            <span v-if="!activeReconciliation.deliveries.length">暂无</span>
            <span v-else>{{ activeReconciliation.deliveries.join('、') }}</span>
          </p>
        </div>
      </article>
    </section>

    <section class="desk-panel" aria-labelledby="delivery-title">
      <h3 id="delivery-title">签发和归档</h3>
      <RouterLink to="/delivery-reader">打开交付件查验页</RouterLink>
      <label v-if="docket.deliveries.length" class="desk-field">签发编号
        <select v-model="deliveryKey">
          <option value="">请选择签发件</option>
          <option v-for="item in docket.deliveries" :key="item.copy.reference" :value="item.copy.reference">
            {{ item.copy.reference }} · {{ item.copy.counterparty }}
          </option>
        </select>
      </label>
      <p v-else>还没有签发件。</p>
      <article v-if="delivery" aria-label="交付件">
        <p>{{ delivery.copy.reference }} · {{ delivery.copy.counterparty }}</p>
        <p v-if="delivery.reconciliationId" class="muted">发起核对：{{ delivery.reconciliationId }}</p>
        <ContractSections :sections="delivery.copy.sections" />
        <p v-if="delivery.acknowledgedAt">已登记收件回执<span v-if="delivery.receipt">（文件已核对）</span></p>
        <p v-if="delivery.archivedAt">已归档</p>
        <div class="desk-actions">
          <button class="btn" type="button" @click="downloadCopy(delivery.copy)">下载交付件</button>
          <button class="btn" type="button" :disabled="!!delivery.acknowledgedAt" @click="markReceived">手工登记收件回执</button>
          <label>核对收件回执文件 <input type="file" accept="application/json,.json" :disabled="!!delivery.archivedAt" @change="checkReceiptFile" /></label>
          <button class="btn" type="button" :disabled="!delivery.acknowledgedAt || !!delivery.archivedAt" @click="markArchived">归档交付件</button>
        </div>
      </article>
    </section>
    <section class="desk-panel" aria-labelledby="dispatch-title">
      <h3 id="dispatch-title">交接批次</h3>
      <form v-if="docket.deliveries.length" @submit.prevent="createDispatch">
        <label class="desk-field">交接批号 <input v-model="dispatchId" required maxlength="48" /></label>
        <fieldset>
          <legend>选入签发件</legend>
          <div v-for="item in docket.deliveries" :key="item.copy.reference">
            <label><input v-model="dispatchReferences" type="checkbox" :value="item.copy.reference" /> {{ item.copy.reference }} · {{ item.copy.counterparty }}</label>
          </div>
        </fieldset>
        <button class="btn" type="submit">登记交接批次</button>
      </form>
      <p v-else>签发后可将多份材料整理为一个交接包。</p>
      <ul class="reply-list">
        <li v-for="item in docket.dispatches" :key="item.id">
          {{ item.id }} · {{ item.recipient }} · {{ item.references.length }} 份
          <button class="btn" type="button" @click="exportDispatch(item.id)">下载交接包</button>
        </li>
      </ul>
    </section>
    <section v-if="delivery" class="desk-panel" aria-labelledby="reply-title">
      <h3 id="reply-title">办理修订回传</h3>
      <label>选择修订回传文件 <input type="file" accept="application/json,.json" @change="readReplyFile" /></label>
      <p v-if="!replies.length">此签发件没有登记回传。</p>
      <ul v-else class="reply-list">
        <li v-for="reply in replies" :key="JSON.stringify(reply.edit)">
          <p>{{ reply.edit.sectionId }} · {{ reply.edit.replacement }}</p>
          <button v-if="reply.nextReference" class="btn" type="button" @click="reviewKey = reply.nextReference || ''">打开后续材料</button>
          <form v-else @submit.prevent="revise(reply.edit, $event)">
            <label>后续版本 <input name="version" required maxlength="48" /></label>
            <button class="btn" type="submit">创建后续材料</button>
          </form>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { listRows } from '@/data/local-store'
import ContractSections from '@/components/ContractSections.vue'
import {
  acknowledge, approveSection, archiveCopy, convertReconciliation, counterpartySections,
  createReconciliation, createRevisedPacket, downloadCopy, downloadDispatch, dutySamplePackets, findReconciliation,
  isLatestReview, issue, issueFromReconciliation, latestReview, loadDocket, packetKey, readPacket,
  reconciliationRows, reconciliationUsable, recordReceipt, register, registerDispatch, returnForChange,
  samplePacket, saveReturnedEdit, updateDocket, verifyReceipt, verifyReturnedEdit, approvalOf,
} from '@/domain/material-circulation'
import type { Docket, Reconciliation, ReturnedEdit, ScopeRow } from '@/domain/material-circulation'

const docket = ref<Docket>({ reviews: [], deliveries: [], replies: [], dispatches: [], reconciliations: [] })
const route = useRoute()
const input = ref('')
const message = ref('')
const reason = ref('')
const approver = ref('')
const reviewKey = ref('')
const deliveryKey = ref('')
const dispatchId = ref('')
const dispatchReferences = ref<string[]>([])
const baseKey = ref('')
const targetKey = ref('')
const activeReconciliationId = ref('')
const convertKey = ref('')
const current = computed(() => docket.value.reviews.find(review => packetKey(review.packet) === reviewKey.value))
const visibleSections = computed(() => current.value ? counterpartySections(current.value.packet) : [])
const delivery = computed(() => docket.value.deliveries.find(item => item.copy.reference === deliveryKey.value))

const replies = computed(() => docket.value.replies.filter(item => item.edit.reference === deliveryKey.value))

const activeReconciliation = computed<Reconciliation | null>(() =>
  docket.value.reconciliations.find(item => item.id === activeReconciliationId.value) ?? null)

const activeRows = computed<ScopeRow[]>(() =>
  activeReconciliation.value ? reconciliationRows(docket.value, activeReconciliation.value) : [])

const activeUsable = computed(() =>
  activeReconciliation.value ? reconciliationUsable(docket.value, activeReconciliation.value) : false)

const convertCandidates = computed<string[]>(() => {
  const active = activeReconciliation.value
  if (!active) return []
  const target = docket.value.reviews.find(item => packetKey(item.packet) === active.targetKey)
  if (!target) return []
  const targetIndex = docket.value.reviews.indexOf(target)
  return docket.value.reviews
    .filter((item, index) => index > targetIndex && item.packet.documentId === target.packet.documentId)
    .map(item => packetKey(item.packet))
})

const isCurrentLatest = computed(() => (current.value ? isLatestReview(docket.value, packetKey(current.value.packet)) : true))
const latestRevisionOfCurrent = computed(() => {
  if (!current.value) return ''
  return latestReview(docket.value, current.value.packet.documentId)?.packet.revision ?? ''
})

function refresh() {
  try {
    docket.value = loadDocket(localStorage)
  } catch {
    message.value = '本地材料记录无法读取，请保留原记录以备核查。'
  }
}

function prepareSource() {
  const contract = route.query.contract
  if (typeof contract !== 'string' || !contract) return
  const rows = listRows('clause').filter(row => row['文档编号'] === contract && row.status === '已核准')
  if (!rows.length) {
    message.value = '这份合同没有已核准条款。'
    return
  }
  input.value = JSON.stringify({
    documentId: contract,
    revision: '',
    counterparty: '',
    sections: rows.map(row => ({
      id: `clause-${row.id}`,
      text: String(row['条款正文'] ?? ''),
      format: '正文',
      scope: '仅供经办',
    })),
  }, null, 2)
  message.value = '已载入核准条款。请确认版本、交付对象及每段的阅览范围。'
}

onMounted(() => {
  refresh()
  prepareSource()
  window.addEventListener('storage', refresh)
})
onUnmounted(() => window.removeEventListener('storage', refresh))

async function chooseFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  try {
    if (file.size > 256 * 1024) throw new Error('材料超过 256 KiB')
    input.value = await file.text()
    message.value = '文件已载入，确认内容后登记。'
  } catch (error) {
    message.value = error instanceof Error ? error.message : '文件无法读取'
  } finally {
    target.value = ''
  }
}

function change(action: (current: Docket) => void, feedback: string): boolean {
  try {
    docket.value = updateDocket(localStorage, action)
    message.value = feedback
    return true
  } catch (error) {
    message.value = error instanceof Error ? error.message : '材料无法办理'
    return false
  }
}

function loadDutySample(index: number) {
  input.value = JSON.stringify(dutySamplePackets[index], null, 2)
  message.value = `已填入值班示例 ${dutySamplePackets[index].revision}，确认后登记。`
}

function receive() {
  let key = ''
  if (change(data => {
    const packet = readPacket(input.value)
    register(data, packet)
    key = packetKey(packet)
  }, '材料已登记。')) {
    reviewKey.value = key
    reason.value = ''
    input.value = ''
  }
}

function approve(sectionId: string) {
  const key = reviewKey.value
  if (!key) return
  const name = approver.value.trim() || '值班审核人'
  change(data => approveSection(data, key, sectionId, name, new Date().toISOString()), `段落 ${sectionId} 已核准。`)
}

function issueCurrent() {
  const reference = issueSelected(data => issue(data, reviewKey.value, new Date().toISOString()))
  if (reference) deliveryKey.value = reference
}

function issueSelected(action: (data: Docket) => string): string | null {
  let reference: string | null = null
  if (change(data => { reference = action(data) }, '交付件已签发。')) return reference
  return null
}

function returnCurrent() {
  if (change(data => returnForChange(data, reviewKey.value, reason.value), '材料已退回。')) reason.value = ''
}

function buildReconciliation() {
  if (!change(data => {
    const reconciliation = createReconciliation(data, baseKey.value, targetKey.value, new Date().toISOString())
    activeReconciliationId.value = reconciliation.id
  }, '范围核对已建立。')) return
  convertKey.value = ''
}

function openReconciliation(id: string) {
  activeReconciliationId.value = id
  convertKey.value = ''
}

function issueFromActive() {
  const id = activeReconciliationId.value
  const reference = issueSelected(data => issueFromReconciliation(data, id, new Date().toISOString()))
  if (reference) deliveryKey.value = reference
}

// 模拟从保存的 R2 核对页直接点“旧签发”：同一道资格校验会拦住过期正文。
function issueStaleFromActive() {
  const id = activeReconciliationId.value
  const reconciliation = findReconciliation(loadDocket(localStorage), id)
  const reference = issueSelected(data => issue(data, reconciliation.targetKey, new Date().toISOString()))
  if (reference) deliveryKey.value = reference
}

function convertActive() {
  if (!change(data => convertReconciliation(data, activeReconciliationId.value, convertKey.value, new Date().toISOString()),
    '已转到新版本核对，原对照记录保留在审计栏。')) {
    return
  }
  convertKey.value = ''
}

async function checkReceiptFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 8192) throw new Error('收件回执文件超过 8 KiB')
    const receipt = await verifyReceipt(await file.text(), copy)
    if (deliveryKey.value !== copy.reference) throw new Error('选中的签发件已改变，请重新选择回执文件')
    change(data => recordReceipt(data, receipt), '收件回执文件已核对。')
  } catch (error) {
    message.value = error instanceof Error ? error.message : '收件回执无法核对'
  } finally {
    target.value = ''
  }
}

async function readReplyFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  const copy = delivery.value?.copy
  if (!copy || !file) return
  try {
    if (file.size > 16 * 1024) throw new Error('修订回传文件超过 16 KiB')
    const edit = await verifyReturnedEdit(await file.text(), copy)
    if (deliveryKey.value !== copy.reference) throw new Error('签发件已切换，请重新选择回传文件')
    change(data => saveReturnedEdit(data, edit), '修订回传已登记。')
  } catch (error) {
    message.value = error instanceof Error ? error.message : '修订回传无法办理'
  } finally {
    target.value = ''
  }
}

function revise(edit: ReturnedEdit, event: Event) {
  const form = event.target as HTMLFormElement
  const version = String(new FormData(form).get('version') ?? '')
  let next = ''
  if (change(data => { next = createRevisedPacket(data, edit, version) }, '后续材料已登记，等待审阅。')) {
    reviewKey.value = next
    reason.value = ''
  }
}

function createDispatch() {
  if (change(data => registerDispatch(data, dispatchId.value, dispatchReferences.value, new Date().toISOString()), '交接批次已登记。')) {
    dispatchId.value = ''
    dispatchReferences.value = []
  }
}

function exportDispatch(id: string) {
  try {
    downloadDispatch(loadDocket(localStorage), id)
  } catch (error) {
    message.value = error instanceof Error ? error.message : '交接包无法下载'
  }
}

function markReceived() {
  change(data => acknowledge(data, deliveryKey.value, new Date().toISOString()), '收件回执已登记。')
}

function markArchived() {
  change(data => archiveCopy(data, deliveryKey.value, new Date().toISOString()), '交付件已归档。')
}
</script>

<style scoped>
.circulation { max-width: 72rem; }
.desk-panel { margin-block: 1rem; padding: 1rem; border: 1px solid #d7dee8; border-radius: .5rem; background: white; }
.desk-panel h3 { margin: 0 0 .8rem; }
.desk-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; }
.desk-field { display: grid; gap: .35rem; margin-block: .75rem; max-width: 44rem; }
.desk-field textarea, .desk-field input, .desk-field select { font: inherit; padding: .5rem; border: 1px solid #aab5c3; border-radius: .3rem; width: 100%; }
.desk-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 1rem; margin-block: .75rem; }
.desk-columns section { padding: .7rem; background: #f6f8fa; border-radius: .3rem; }
.desk-columns h4 { margin: 0; }
.desk-feedback { padding: .7rem; background: #eef4fc; }
.reply-list { padding-inline-start: 1.5rem; }
.approval-box, .audit-box, .recon-detail { margin-block: 1rem; padding: .8rem; border: 1px solid #d7dee8; border-radius: .4rem; background: #fbfcfe; }
.scope-table { width: 100%; margin-block: .6rem; font-size: .92rem; }
.scope-table td, .scope-table th { padding: .45rem; vertical-align: top; }
.scope-table small { display: block; color: #4b5563; }
.scope-新增 { background: #eef9f0; }
.scope-收回 { background: #fdf1ef; }
.scope-warning { padding: .6rem; background: #fdf1ef; border: 1px solid #e3b7b0; border-radius: .3rem; }
.scope-ok { padding: .6rem; background: #eef9f0; border: 1px solid #b6dcc0; border-radius: .3rem; }
.scope-form { display: flex; flex-wrap: wrap; gap: .8rem; align-items: end; }
.scope-form label { display: grid; gap: .3rem; }
.scope-form select { font: inherit; padding: .45rem; min-width: 12rem; }
.link-btn { padding: 0; border: none; background: none; color: #1d4ed8; text-decoration: underline; font: inherit; cursor: pointer; }
.muted { color: #4b5563; }
.audit-box h5 { margin: .4rem 0; }
</style>
