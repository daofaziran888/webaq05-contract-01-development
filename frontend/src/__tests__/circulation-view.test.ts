// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
}))

import CirculationView from '@/views/CirculationView.vue'
import { dutySamplePackets, loadDocket } from '@/domain/material-circulation'

const STORAGE_KEY = 'contract-review-desk:circulation:v1'

function mountView() {
  return mount(CirculationView, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
}

async function registerVersion(wrapper: ReturnType<typeof mountView>, index: number) {
  const buttons = wrapper.findAll('button')
  await buttons.find(button => button.text() === `填入值班示例 R${index + 1}`)!.trigger('click')
  await wrapper.findAll('button').find(button => button.text() === '登记材料')!.trigger('click')
}

async function clickButton(wrapper: ReturnType<typeof mountView>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  expect(button, `缺少按钮：${text}`).toBeTruthy()
  await button!.trigger('click')
}

// “建立范围核对”是表单提交按钮，需要触发表单 submit 才会走 @submit.prevent。
async function submitScopeForm(wrapper: ReturnType<typeof mountView>) {
  await wrapper.find('.scope-form').element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await wrapper.vm.$nextTick()
}

async function approveAllVisible(wrapper: ReturnType<typeof mountView>) {
  const buttons = wrapper.findAll('.approval-box button')
  for (const button of buttons) await button.trigger('click')
}

function scopeSelects(wrapper: ReturnType<typeof mountView>) {
  return wrapper.find('.scope-form').findAll('select')
}

describe('合同材料流转工作台：值班端到端交互', () => {
  beforeEach(() => localStorage.removeItem(STORAGE_KEY))

  it('R1/R2 核对、R3 撤期限，地点先实发、期限核准后补发，旧签发与重复提交被拦', async () => {
    const wrapper = mountView()

    // 登记 R1、R2 并分别核准全部对外段落，再建立 R1→R2 核对
    await registerVersion(wrapper, 0)
    await approveAllVisible(wrapper)
    await registerVersion(wrapper, 1)
    await approveAllVisible(wrapper)

    const selects = scopeSelects(wrapper)
    await selects[0].setValue('HT-041/R1')
    await selects[1].setValue('HT-041/R2')
    await submitScopeForm(wrapper)

    // 经办准备签发时 R3 到达：R3 自动继承未变地点的核准，改动的期限回到待核准
    await registerVersion(wrapper, 2)
    let docket = loadDocket(localStorage)
    const r3 = docket.reviews.find(review => review.packet.revision === 'R3')!
    expect(r3.approvals.map(item => item.sectionId)).toEqual(['delivery-place'])

    // 建立 R2→R3 核对并打开
    const selects2 = scopeSelects(wrapper)
    await selects2[0].setValue('HT-041/R2')
    await selects2[1].setValue('HT-041/R3')
    await submitScopeForm(wrapper)
    const reconLinks = wrapper.findAll('.recon-list button')
    await reconLinks.find(button => button.text().includes('R2 → HT-041/R3'))!.trigger('click')

    // 核对表显示期限正文变化、待核准；内部段落不进入核对表
    const detailText = wrapper.find('.recon-detail').text()
    expect(detailText).toContain('acceptance-term')
    expect(detailText).toContain('待核准')
    expect(detailText).not.toContain('internal-note')

    // 从 R2→R3 核对实发地点件：首件不含期限
    await clickButton(wrapper, '按核对结果实发本次交付')
    docket = loadDocket(localStorage)
    expect(docket.deliveries).toHaveLength(1)
    expect(docket.deliveries[0].copy.sections.map(section => section.id)).toEqual(['delivery-place'])
    expect(wrapper.find('[aria-label="交付件"]').text()).not.toContain('验收期限')

    // 另一窗口重复提交：期限未核准前被“未获准”拦截，不产生新交付
    await clickButton(wrapper, '按核对结果实发本次交付')
    expect(wrapper.find('.desk-feedback').text()).toContain('未获准')
    expect(loadDocket(localStorage).deliveries).toHaveLength(1)

    // 值班审核人当班核准 R3 新期限
    const approvalButtons = wrapper.findAll('.approval-box button')
    expect(approvalButtons).toHaveLength(1)
    await approvalButtons[0].trigger('click')
    let docket2 = loadDocket(localStorage)
    expect(docket2.reviews.find(item => item.packet.revision === 'R3')!.approvals.map(item => item.sectionId))
      .toContain('acceptance-term')

    // 补发期限件，同一首件版本、#2 引用
    await clickButton(wrapper, '按核对结果实发本次交付')
    docket2 = loadDocket(localStorage)
    expect(docket2.deliveries).toHaveLength(2)
    expect(docket2.deliveries[1].copy.reference).toBe('HT-041/R3#2')
    expect(docket2.deliveries[1].copy.sections.map(section => section.id)).toEqual(['acceptance-term'])

    // 全部段落交付后再点一次：被“重复提交”拦截
    await clickButton(wrapper, '按核对结果实发本次交付')
    expect(wrapper.find('.desk-feedback').text()).toContain('重复提交')
    expect(loadDocket(localStorage).deliveries).toHaveLength(2)

    // 从保存的 R1→R2 核对页点旧签发：提示不可沿用，且被最新版本拦截
    await reconLinks.find(button => button.text().includes('R1 → HT-041/R2'))!.trigger('click')
    expect(wrapper.find('.recon-detail .scope-warning').text()).toContain('不能直接用于本次签发')
    await clickButton(wrapper, '旧签发')
    expect(wrapper.find('.desk-feedback').text()).toContain('替代')
    expect(loadDocket(localStorage).deliveries).toHaveLength(2)

    // 审计栏保留历次对照
    const audit = wrapper.find('.audit-box').text()
    expect(audit).toContain('HT-041/R1 → HT-041/R2')
  })

  it('转核对路径：R1→R2 核对转成 R3 核对后可继续签发', async () => {
    const wrapper = mountView()
    await registerVersion(wrapper, 0)
    await approveAllVisible(wrapper)
    await registerVersion(wrapper, 1)
    await approveAllVisible(wrapper)

    const selects = scopeSelects(wrapper)
    await selects[0].setValue('HT-041/R1')
    await selects[1].setValue('HT-041/R2')
    await submitScopeForm(wrapper)

    // R3 到达后，原核对提示不可沿用
    await registerVersion(wrapper, 2)
    expect(wrapper.find('.recon-detail .scope-warning').text()).toContain('不能直接用于本次签发')

    // 转到 R3 核对
    const convertSelect = wrapper.find('.recon-detail select')
    await convertSelect.setValue('HT-041/R3')
    await clickButton(wrapper, '转核对')
    expect(wrapper.find('.recon-detail').text()).toContain('可沿用')
    expect(wrapper.find('.audit-box').text()).toContain('HT-041/R1 → HT-041/R2')
    expect(wrapper.find('.audit-box').text()).toContain('HT-041/R2 → HT-041/R3')

    // R3 地点已继承核准，直接实发地点件，并记录发起核对
    await clickButton(wrapper, '按核对结果实发本次交付')
    const docket = loadDocket(localStorage)
    expect(docket.deliveries[0].copy.sections.map(section => section.id)).toEqual(['delivery-place'])
    expect(docket.deliveries[0].reconciliationId).toMatch(/^RC-/)
  })
})
