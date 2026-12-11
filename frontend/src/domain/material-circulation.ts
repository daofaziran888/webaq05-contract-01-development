export const formats = ['正文', '强调', '重点', '删除线'] as const
export const scopes = ['对方可阅', '仅供经办'] as const
const storageKey = 'contract-review-desk:circulation:v1'
const maxIntakeSize = 256 * 1024

export type Format = (typeof formats)[number]
export type Scope = (typeof scopes)[number]
export type Section = { id: string; text: string; format: Format; scope: Scope }
export type Packet = {
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
}
export type Review = {
  packet: Packet
  state: '待审阅' | '已签发' | '已退回'
  reason: string
  registeredAt: string
  approvals: SectionApproval[]
  deliveredSectionIds: string[]
}
export type SectionApproval = { sectionId: string; approvedBy: string; approvedAt: string }
export type Copy = {
  reference: string
  documentId: string
  revision: string
  counterparty: string
  sections: Section[]
  issuedAt: string
}
export type Receipt = { reference: string; copyDigest: string; acknowledgedAt: string }
export type Delivery = {
  copy: Copy
  acknowledgedAt: string | null
  archivedAt: string | null
  receipt?: Receipt
  reconciliationId: string | null
}
export type ReturnedEdit = { reference: string; copyDigest: string; sectionId: string; replacement: string }
export type ReplyRecord = { edit: ReturnedEdit; nextReference: string | null }
export type Dispatch = {
  id: string
  recipient: string
  references: string[]
  createdAt: string
}
export type ScopeKind = '新增' | '收回' | '仍获准'
export type ScopeRow = {
  id: string
  kind: ScopeKind
  changed: boolean
  base: Section | null
  target: Section | null
  approval: SectionApproval | null
}
export type ReconciliationTurn = { baseKey: string; targetKey: string; reconciledAt: string }
export type Reconciliation = {
  id: string
  documentId: string
  baseKey: string
  targetKey: string
  turns: ReconciliationTurn[]
  deliveries: string[]
  createdAt: string
}
export type Docket = {
  reviews: Review[]
  deliveries: Delivery[]
  replies: ReplyRecord[]
  dispatches: Dispatch[]
  reconciliations: Reconciliation[]
}

export const samplePacket: Packet = {
  documentId: 'HT-041', revision: 'R1', counterparty: '北岭设备合作方',
  sections: [
    { id: 'delivery', text: '验收件周五 16 时交接', format: '重点', scope: '对方可阅' },
    { id: 'legal-note', text: '经办律师另行确认备用验收人', format: '强调', scope: '仅供经办' },
  ],
}

// 值班场景示例：R1、R2 两次实际交阅；R3 撤下 R2 的验收期限，新期限尚待值班审核人核准。
// 交货地点三版未变，R3 登记时沿用既有核准；验收期限正文变化后不再继承核准。
export const dutySamplePackets: Packet[] = [
  {
    documentId: 'HT-041', revision: 'R1', counterparty: '北岭设备合作方',
    sections: [
      { id: 'delivery-place', text: '交货地点：北岭三号仓月台二', format: '重点', scope: '对方可阅' },
      { id: 'acceptance-term', text: '验收期限：签收后 5 个工作日内完成', format: '正文', scope: '对方可阅' },
      { id: 'internal-note', text: '内部备忘：备用仓联系人由经办律师落实', format: '强调', scope: '仅供经办' },
    ],
  },
  {
    documentId: 'HT-041', revision: 'R2', counterparty: '北岭设备合作方',
    sections: [
      { id: 'delivery-place', text: '交货地点：北岭三号仓月台二', format: '重点', scope: '对方可阅' },
      { id: 'acceptance-term', text: '验收期限：签收后 3 个工作日内完成', format: '正文', scope: '对方可阅' },
      { id: 'internal-note', text: '内部备忘：R2 起改用北岭自有物流预约', format: '强调', scope: '仅供经办' },
    ],
  },
  {
    documentId: 'HT-041', revision: 'R3', counterparty: '北岭设备合作方',
    sections: [
      { id: 'delivery-place', text: '交货地点：北岭三号仓月台二', format: '重点', scope: '对方可阅' },
      { id: 'acceptance-term', text: '验收期限：签收后 7 个工作日内，并以双方书面确认为准', format: '正文', scope: '对方可阅' },
      { id: 'internal-note', text: '内部备忘：新期限需值班审核人当班核准后方可交付', format: '强调', scope: '仅供经办' },
    ],
  },
]

function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new Error(`${label}需要填写，且最多 ${maximum} 个字符`)
  }
  return value.trim()
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}无效`)
  return value as Record<string, unknown>
}

function editionId(value: unknown, label: string): string {
  const id = text(value, label, 48)
  if (!/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/.test(id)) throw new Error(`${label}只能使用字母、数字、点、连字符和下划线`)
  return id
}

function parseDocument(input: string, label: string, maxSize = maxIntakeSize): Record<string, unknown> {
  if (new TextEncoder().encode(input).length > maxSize) throw new Error(`${label}超过 ${maxSize / 1024} KiB`)
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    throw new Error(`${label}需要使用 JSON 格式`)
  }
  return record(value, label)
}

export function readPacket(input: string): Packet {
  return parsePacket(parseDocument(input, '收件材料'))
}

function parsePacket(raw: Record<string, unknown>): Packet {
  if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > 100) {
    throw new Error('材料需要包含 1 至 100 段内容')
  }
  const known = new Set<string>()
  const sections = raw.sections.map((value: unknown, index: number): Section => {
    const item = record(value, `第 ${index + 1} 段`)
    const id = editionId(item.id, '段落编号')
    if (known.has(id)) throw new Error(`段落编号重复：${id}`)
    known.add(id)
    const format = formats.find(candidate => candidate === item.format)
    const scope = scopes.find(candidate => candidate === item.scope)
    if (!format || !scope) throw new Error(`段落 ${id} 的格式或阅览范围无效`)
    return { id, format, scope, text: text(item.text, '段落正文', 2000) }
  })
  return {
    documentId: editionId(raw.documentId, '合同编号'),
    revision: editionId(raw.revision, '材料版本'),
    counterparty: text(raw.counterparty, '交付对象', 120),
    sections,
  }
}

export function packetKey(packet: Packet): string {
  return `${packet.documentId}/${packet.revision}`
}

export function counterpartySections(packet: Packet): Section[] {
  return packet.sections.filter(section => section.scope === '对方可阅')
}

function emptyDocket(): Docket {
  return { reviews: [], deliveries: [], replies: [], dispatches: [], reconciliations: [] }
}

export function loadDocket(storage: Storage): Docket {
  const saved = storage.getItem(storageKey)
  if (!saved) return emptyDocket()
  const parsed = JSON.parse(saved) as Partial<Docket>
  const docket: Docket = {
    reviews: (parsed.reviews ?? []).map(review => ({
      packet: review.packet,
      state: review.state,
      reason: review.reason ?? '',
      registeredAt: review.registeredAt ?? new Date(0).toISOString(),
      approvals: review.approvals ?? [],
      // 旧台账没有逐件交付记录时，已签发评审件视为其对外段落均已交付。
      deliveredSectionIds: review.deliveredSectionIds
        ?? (review.state === '已签发' ? counterpartySections(review.packet).map(section => section.id) : []),
    })),
    deliveries: (parsed.deliveries ?? []).map(delivery => ({ ...delivery, reconciliationId: delivery.reconciliationId ?? null })),
    replies: parsed.replies ?? [],
    dispatches: parsed.dispatches ?? [],
    reconciliations: parsed.reconciliations ?? [],
  }
  return docket
}

export function updateDocket(storage: Storage, change: (current: Docket) => void): Docket {
  const current = loadDocket(storage)
  change(current)
  storage.setItem(storageKey, JSON.stringify(current))
  return current
}

export function register(docket: Docket, packet: Packet, date: string = new Date().toISOString()) {
  if (docket.reviews.some(review => packetKey(review.packet) === packetKey(packet))) {
    throw new Error('同一合同和版本已经登记，请打开原审阅记录')
  }
  // 同一合同、同一交付对象的上一版交阅中，正文与格式都未变的对外段落沿用原核准；
  // 新增或改动段落必须重新核准，避免把未获准内容带入新版。
  const previous = docket.reviews.filter(review =>
    review.packet.documentId === packet.documentId && review.packet.counterparty === packet.counterparty)
    .at(-1)
  const approvals: SectionApproval[] = []
  if (previous) {
    for (const section of packet.sections) {
      if (section.scope !== '对方可阅') continue
      const old = previous.packet.sections.find(item => item.id === section.id)
      const oldApproval = approvalOf(previous, section.id)
      if (old && old.scope === '对方可阅' && sameContent(old, section) && oldApproval) {
        approvals.push({ ...oldApproval })
      }
    }
  }
  docket.reviews.push({
    packet,
    state: '待审阅',
    reason: '',
    registeredAt: date,
    approvals,
    deliveredSectionIds: [],
  })
}

function findReview(docket: Docket, key: string): Review {
  const review = docket.reviews.find(item => packetKey(item.packet) === key)
  if (!review) throw new Error('请先选中要办理的审阅材料')
  return review
}

function reviewIndex(docket: Docket, key: string): number {
  const index = docket.reviews.findIndex(item => packetKey(item.packet) === key)
  if (index < 0) throw new Error('请先选中要办理的审阅材料')
  return index
}

export function latestReview(docket: Docket, documentId: string): Review | null {
  const matches = docket.reviews.filter(review => review.packet.documentId === documentId)
  return matches.length ? matches[matches.length - 1] : null
}

export function isLatestReview(docket: Docket, key: string): boolean {
  const review = docket.reviews.find(item => packetKey(item.packet) === key)
  if (!review) return false
  const latest = latestReview(docket, review.packet.documentId)
  return !!latest && packetKey(latest.packet) === key
}

export function approvalOf(review: Review, sectionId: string): SectionApproval | null {
  return review.approvals.find(item => item.sectionId === sectionId) ?? null
}

function externalSection(review: Review, sectionId: string): Section {
  const section = review.packet.sections.find(item => item.id === sectionId)
  if (!section || section.scope !== '对方可阅') throw new Error('该段落不是对方可阅段落，不能核准对外交付')
  return section
}

export function approveSection(docket: Docket, key: string, sectionId: string, approvedBy: string, date: string) {
  const review = findReview(docket, key)
  externalSection(review, sectionId)
  const approver = text(approvedBy, '核准人', 60)
  const approvedAt = timestamp(date)
  const existing = approvalOf(review, sectionId)
  if (existing) {
    existing.approvedBy = approver
    existing.approvedAt = approvedAt
  } else {
    review.approvals.push({ sectionId, approvedBy: approver, approvedAt })
  }
}

function sameContent(left: Section, right: Section): boolean {
  return left.text === right.text && left.format === right.format
}

// 对照两版原件中实际可对外的段落集合，给出新增、收回与仍获准段落。
// 仅供经办段落不进入对照结果，也永远不会进入交付件。
export function compareScopes(base: Packet, target: Packet): ScopeRow[] {
  const baseExternal = new Map(counterpartySections(base).map(section => [section.id, section]))
  const targetExternal = new Map(counterpartySections(target).map(section => [section.id, section]))
  const ids = [...new Set([...baseExternal.keys(), ...targetExternal.keys()])]
  return ids.map(id => {
    const left = baseExternal.get(id) ?? null
    const right = targetExternal.get(id) ?? null
    const kind: ScopeKind = left && right ? '仍获准' : right ? '新增' : '收回'
    return {
      id,
      kind,
      changed: !!(left && right && !sameContent(left, right)),
      base: left,
      target: right,
      approval: null,
    }
  })
}

// 范围核对带上目标版的实际核准状态，便于核对人判断哪些段落本次可以交付。
export function reconciliationRows(docket: Docket, reconciliation: Reconciliation): ScopeRow[] {
  const base = findReview(docket, reconciliation.baseKey).packet
  const target = findReview(docket, reconciliation.targetKey)
  return compareScopes(base, target.packet).map(row => ({
    ...row,
    approval: row.target ? approvalOf(target, row.id) : null,
  }))
}

export function findReconciliation(docket: Docket, id: string): Reconciliation {
  const reconciliation = docket.reconciliations.find(item => item.id === id)
  if (!reconciliation) throw new Error('范围核对不存在，请先建立核对')
  return reconciliation
}

export function reconciliationsForTarget(docket: Docket, key: string): Reconciliation[] {
  return docket.reconciliations.filter(item => item.targetKey === key || item.baseKey === key)
}

// 只有核对目标仍是该合同最新登记的交阅版本，本次签发才能沿用这份核对。
export function reconciliationUsable(docket: Docket, reconciliation: Reconciliation): boolean {
  const target = docket.reviews.find(item => packetKey(item.packet) === reconciliation.targetKey)
  if (!target) return false
  const latest = latestReview(docket, target.packet.documentId)
  return !!latest && packetKey(latest.packet) === reconciliation.targetKey
}

export function createReconciliation(
  docket: Docket,
  baseKey: string,
  targetKey: string,
  date: string,
  id?: string,
): Reconciliation {
  const baseIndex = reviewIndex(docket, baseKey)
  const targetIndex = reviewIndex(docket, targetKey)
  const base = docket.reviews[baseIndex]
  const target = docket.reviews[targetIndex]
  if (base.packet.documentId !== target.packet.documentId) throw new Error('只能核对同一合同的两次交阅')
  if (base.packet.counterparty !== target.packet.counterparty) throw new Error('两次交阅的交付对象不一致，不能核对')
  if (baseIndex >= targetIndex) throw new Error('请按交阅先后选择旧版与新版')
  const existing = docket.reconciliations.find(item => item.baseKey === baseKey && item.targetKey === targetKey)
  if (existing) return existing
  const reconciledAt = timestamp(date)
  const reconciliationId = id ?? nextReconciliationId(docket, base.packet.documentId)
  if (docket.reconciliations.some(item => item.id === reconciliationId)) throw new Error('核对编号已经存在，请打开原核对')
  const reconciliation: Reconciliation = {
    id: reconciliationId,
    documentId: base.packet.documentId,
    baseKey,
    targetKey,
    turns: [{ baseKey, targetKey, reconciledAt }],
    deliveries: [],
    createdAt: reconciledAt,
  }
  docket.reconciliations.push(reconciliation)
  return reconciliation
}

function nextReconciliationId(docket: Docket, documentId: string): string {
  const prefix = `RC-${documentId.replace(/[^A-Za-z0-9]+/g, '-')}`
  let sequence = docket.reconciliations.filter(item => item.id.startsWith(prefix)).length + 1
  let id = `${prefix}-${sequence}`
  while (docket.reconciliations.some(item => item.id === id)) {
    sequence += 1
    id = `${prefix}-${sequence}`
  }
  return id
}

// 将原核对转到更新的交阅版本：原对照记录保留在 turns 里备查。
export function convertReconciliation(docket: Docket, id: string, newTargetKey: string, date: string): Reconciliation {
  const reconciliation = findReconciliation(docket, id)
  const currentIndex = reviewIndex(docket, reconciliation.targetKey)
  const nextIndex = reviewIndex(docket, newTargetKey)
  const current = docket.reviews[currentIndex]
  const next = docket.reviews[nextIndex]
  if (current.packet.documentId !== next.packet.documentId) throw new Error('只能转到同一合同的新版本')
  if (nextIndex <= currentIndex) throw new Error('转核对的目标版本必须比当前目标更新')
  const reconciledAt = timestamp(date)
  reconciliation.turns.push({ baseKey: reconciliation.targetKey, targetKey: newTargetKey, reconciledAt })
  reconciliation.targetKey = newTargetKey
  return reconciliation
}

function eligibleSections(review: Review): Section[] {
  return review.packet.sections.filter(section =>
    section.scope === '对方可阅'
    && !!approvalOf(review, section.id)
    && !review.deliveredSectionIds.includes(section.id))
}

function issueCopy(docket: Docket, key: string, date: string, reconciliationId: string | null): string {
  const review = findReview(docket, key)
  if (review.state === '已退回') throw new Error('这份材料已退回，不能签发')
  if (!isLatestReview(docket, key)) {
    const latest = latestReview(docket, review.packet.documentId)
    throw new Error(`该版本已被新版交阅 ${latest ? packetKey(latest.packet) : ''} 替代，不能再签发旧版正文`)
  }
  const sections = eligibleSections(review)
  if (!sections.length) {
    const pending = counterpartySections(review.packet).filter(section => !approvalOf(review, section.id))
    throw new Error(pending.length
      ? '尚有对外段落未获准，不能把待审段落作为已交内容签发'
      : '可交付段落都已实发，不能重复提交')
  }
  const prior = docket.deliveries.filter(delivery =>
    delivery.copy.reference === key || delivery.copy.reference.startsWith(`${key}#`)).length
  const reference = prior ? `${key}#${prior + 1}` : key
  const { documentId, revision, counterparty } = review.packet
  const copy = { reference, documentId, revision, counterparty, sections, issuedAt: timestamp(date) }
  docket.deliveries.push({ copy, acknowledgedAt: null, archivedAt: null, reconciliationId })
  review.deliveredSectionIds.push(...sections.map(section => section.id))
  review.state = '已签发'
  if (reconciliationId) findReconciliation(docket, reconciliationId).deliveries.push(reference)
  return reference
}

// 旧签发入口：同样受最新版本与段落核准约束，防止过期正文或待审稿流出。
export function issue(docket: Docket, key: string, date: string): string {
  return issueCopy(docket, key, date, null)
}

export function issueFromReconciliation(docket: Docket, id: string, date: string): string {
  const reconciliation = findReconciliation(docket, id)
  if (!reconciliationUsable(docket, reconciliation)) {
    throw new Error('核对目标已不是最新交阅版本，请先转到新版本核对后再签发')
  }
  return issueCopy(docket, reconciliation.targetKey, date, id)
}

export function returnForChange(docket: Docket, key: string, reason: string) {
  const review = findReview(docket, key)
  if (review.state !== '待审阅') throw new Error('这份材料已办结，请重新打开记录核对')
  review.reason = text(reason, '退回原因', 1000)
  review.state = '已退回'
}

function findDelivery(docket: Docket, reference: string): Delivery {
  const delivery = docket.deliveries.find(item => item.copy.reference === reference)
  if (!delivery) throw new Error('请先选中要办理的签发件')
  return delivery
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new Error('签发或收件时间无效')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) throw new Error('签发或收件时间无效')
  return value
}

// 交付件引用允许同一评审件分件签发的 #序号 后缀。
function copyReferencePattern(baseReference: string): RegExp {
  const escaped = baseReference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${escaped}(?:#\\d+)?$`)
}

export function readCopy(input: string): Copy {
  const raw = parseDocument(input, '交付件')
  const { documentId, revision, counterparty, sections } = parsePacket(raw)
  const baseReference = `${documentId}/${revision}`
  if (typeof raw.reference !== 'string' || !copyReferencePattern(baseReference).test(raw.reference)
    || sections.some(section => section.scope !== '对方可阅')) {
    throw new Error('该文件无法作为交付件查阅')
  }
  return { reference: raw.reference, documentId, revision, counterparty, sections, issuedAt: timestamp(raw.issuedAt) }
}

export async function makeReceipt(copy: Copy): Promise<Receipt> {
  return { reference: copy.reference, copyDigest: await copyDigest(copy), acknowledgedAt: new Date().toISOString() }
}

export async function verifyReceipt(input: string, copy: Copy): Promise<Receipt> {
  const raw = parseDocument(input, '收件回执')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('该回执与选中的签发件不匹配')
  const acknowledgedAt = timestamp(raw.acknowledgedAt)
  if (acknowledgedAt < copy.issuedAt) throw new Error('收件时间早于签发时间')
  return { reference: copy.reference, copyDigest: digest, acknowledgedAt }
}

async function copyDigest(copy: Copy): Promise<string> {
  const stable = readCopy(JSON.stringify(copy))
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(stable)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function recordReceipt(docket: Docket, receipt: Receipt) {
  const delivery = findDelivery(docket, receipt.reference)
  if (delivery.archivedAt) throw new Error('该签发件已经归档')
  if (delivery.receipt) {
    if (delivery.receipt.acknowledgedAt !== receipt.acknowledgedAt) throw new Error('该签发件已有收件回执')
    return
  }
  delivery.receipt = receipt
  delivery.acknowledgedAt = receipt.acknowledgedAt
}

export function acknowledge(docket: Docket, reference: string, date: string) {
  const delivery = findDelivery(docket, reference)
  if (!delivery.acknowledgedAt) delivery.acknowledgedAt = date
}

export function archiveCopy(docket: Docket, reference: string, date: string) {
  const delivery = findDelivery(docket, reference)
  if (!delivery.acknowledgedAt) throw new Error('请先登记收件回执')
  if (!delivery.archivedAt) delivery.archivedAt = date
}

function replyFields(copy: Copy, sectionId: unknown, replacement: unknown) {
  const id = editionId(sectionId, '回传段落')
  if (!copy.sections.some(section => section.id === id)) throw new Error('签发件里没有这个段落')
  return { sectionId: id, replacement: text(replacement, '拟改正文', 2000) }
}

export async function makeReturnedEdit(copy: Copy, sectionId: string, replacement: string): Promise<ReturnedEdit> {
  const fields = replyFields(copy, sectionId, replacement)
  return { reference: copy.reference, copyDigest: await copyDigest(copy), ...fields }
}

export async function verifyReturnedEdit(input: string, copy: Copy): Promise<ReturnedEdit> {
  const raw = parseDocument(input, '修订回传')
  const digest = await copyDigest(copy)
  if (raw.reference !== copy.reference || raw.copyDigest !== digest) throw new Error('修订回传与选中的签发件不匹配')
  return { reference: copy.reference, copyDigest: digest, ...replyFields(copy, raw.sectionId, raw.replacement) }
}

export function saveReturnedEdit(docket: Docket, edit: ReturnedEdit) {
  findDelivery(docket, edit.reference)
  const same = docket.replies.some(({ edit: known }) =>
    known.reference === edit.reference && known.sectionId === edit.sectionId && known.replacement === edit.replacement,
  )
  if (!same) docket.replies.push({ edit, nextReference: null })
}

function reviewKeyOf(reference: string): string {
  return reference.split('#')[0]
}

export function createRevisedPacket(
  docket: Docket,
  edit: ReturnedEdit,
  version: string,
  date: string = new Date().toISOString(),
): string {
  const candidate = docket.replies.find(item => item.edit.reference === edit.reference &&
    item.edit.sectionId === edit.sectionId && item.edit.replacement === edit.replacement)
  if (!candidate) throw new Error('请先登记修订回传')
  if (candidate.nextReference) return candidate.nextReference
  const original = docket.reviews.find(item => packetKey(item.packet) === reviewKeyOf(edit.reference))
  if (!original || original.state === '已退回') throw new Error('签发原件无法找到')
  const packet: Packet = {
    ...original.packet,
    revision: editionId(version, '后续材料版本'),
    sections: original.packet.sections.map(section => section.id === edit.sectionId && section.scope === '对方可阅'
      ? { ...section, text: edit.replacement }
      : section),
  }
  // 与上一版正文、格式完全一致的对外段落沿用原核准；新增或改动段落回到待核准。
  const approvals = packet.sections
    .filter(section => section.scope === '对方可阅')
    .map(section => {
      const previous = original.packet.sections.find(item => item.id === section.id)
      const previousApproval = approvalOf(original, section.id)
      if (previous && previous.scope === '对方可阅' && sameContent(previous, section) && previousApproval) {
        return { ...previousApproval }
      }
      return null
    })
    .filter((approval): approval is SectionApproval => !!approval)
  register(docket, packet, date)
  const created = findReview(docket, packetKey(packet))
  created.approvals = approvals
  const key = packetKey(packet)
  candidate.nextReference = key
  return key
}

export function registerDispatch(docket: Docket, id: string, references: string[], date: string) {
  id = editionId(id, '交接批号')
  if (!references.length || references.length > 20) throw new Error('请选择 1 至 20 份签发件')
  if (docket.dispatches.some(item => item.id === id)) throw new Error('交接批号已经存在，请打开原批次')
  const copies = [...new Set(references)].map(reference => findDelivery(docket, reference).copy)
  const recipient = copies[0].counterparty
  if (copies.some(copy => copy.counterparty !== recipient)) throw new Error('请将不同交付对象分开交接')
  const encoded = JSON.stringify({ batch: id, recipient, copies }, null, 2)
  readDispatchFile(encoded)
  docket.dispatches.push({ id, recipient, references: copies.map(copy => copy.reference), createdAt: date })
}

export function downloadDispatch(docket: Docket, id: string) {
  const dispatch = docket.dispatches.find(item => item.id === id)
  if (!dispatch) throw new Error('交接批次不存在')
  const copies = dispatch.references.map(reference => findDelivery(docket, reference).copy)
  downloadJson({ batch: dispatch.id, recipient: dispatch.recipient, copies }, `${dispatch.id}-dispatch.json`)
}

type DispatchFile = { batch: string; recipient: string; copies: Copy[] }

export function readDispatchFile(input: string): DispatchFile {
  const raw = parseDocument(input, '合同交接包', 2 * 1024 * 1024)
  const batch = editionId(raw.batch, '交接批号')
  const recipient = text(raw.recipient, '交付对象', 120)
  if (!Array.isArray(raw.copies) || !raw.copies.length || raw.copies.length > 20) throw new Error('交接包需要包含 1 至 20 份签发件')
  const copies = raw.copies.map(value => readCopy(JSON.stringify(value)))
  if (new Set(copies.map(copy => copy.reference)).size !== copies.length || copies.some(copy => copy.counterparty !== recipient)) {
    throw new Error('交接包内的签发件重复或交付对象不一致')
  }
  return { batch, recipient, copies }
}

export function downloadJson(value: Copy | Receipt | ReturnedEdit | DispatchFile, filename: string) {
  const body = JSON.stringify(value, null, 2)
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.download = filename
  anchor.href = url
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadCopy(copy: Copy) {
  downloadJson(copy, `${copy.reference.replace(/[/\\]/g, '-')}.json`)
}
