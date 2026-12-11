// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  acknowledge, approveSection, archiveCopy, compareScopes, convertReconciliation, counterpartySections,
  createReconciliation, createRevisedPacket, dutySamplePackets, issue, issueFromReconciliation, latestReview,
  loadDocket, makeReceipt, packetKey, readCopy, reconciliationRows, reconciliationUsable, recordReceipt,
  register, returnForChange, saveReturnedEdit, updateDocket, verifyReceipt, verifyReturnedEdit,
  makeReturnedEdit,
} from '@/domain/material-circulation'
import type { Docket, Packet } from '@/domain/material-circulation'

const STORAGE_KEY = 'contract-review-desk:circulation:v1'
const T = '2026-12-11T08:00:00.000Z'
const LATER = '2026-12-11T09:30:00.000Z'

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key) },
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

function newDocket(): Docket {
  return { reviews: [], deliveries: [], replies: [], dispatches: [], reconciliations: [] }
}

function dutyPackets(): Packet[] {
  return dutySamplePackets.map(packet => JSON.parse(JSON.stringify(packet)))
}

// 同段落数、一段对外段落被换成内部说明的对照包。
function swappedPacket(): Packet {
  return {
    documentId: 'HT-041', revision: 'R2', counterparty: '北岭设备合作方',
    sections: [
      { id: 'delivery-place', text: '交货地点：北岭三号仓月台二', format: '重点', scope: '对方可阅' },
      { id: 'acceptance-term', text: '内部说明：期限改由经办另行通知', format: '强调', scope: '仅供经办' },
      { id: 'internal-note', text: '内部备忘：R2 起改用北岭自有物流预约', format: '强调', scope: '仅供经办' },
    ],
  }
}

describe('范围核对：两次实际交阅的段落级对照', () => {
  it('按实际对外段落列出新增、收回与仍获准，内部段落不进入结果', () => {
    const [r1, r2] = dutyPackets()
    const rows = compareScopes(r1, r2)
    const kinds = Object.fromEntries(rows.map(row => [row.id, row.kind]))
    expect(kinds['delivery-place']).toBe('仍获准')
    expect(kinds['acceptance-term']).toBe('仍获准')
    expect(rows.find(row => row.id === 'acceptance-term')?.changed).toBe(true)
    expect(rows.some(row => row.id === 'internal-note')).toBe(false)
  })

  it('段落数相同但对外段落被换成内部说明时，能确认实际收回的是哪一段', () => {
    const [r1] = dutyPackets()
    const rows = compareScopes(r1, swappedPacket())
    const term = rows.find(row => row.id === 'acceptance-term')
    expect(term?.kind).toBe('收回')
    expect(term?.target).toBeNull()
    expect(term?.base?.text).toContain('验收期限')
  })
})

describe('值班场景：R1/R2 核对、R3 撤期限与两种实发路径', () => {
  let storage: Storage
  let docket: Docket
  let keys: string[]

  beforeEach(() => {
    storage = memoryStorage()
    docket = newDocket()
    const packets = dutyPackets()
    packets.forEach((packet, index) => register(docket, packet, T))
    keys = packets.map(packet => {
      const key = packetKey(packet)
      return key
    })
    expect(keys).toEqual(['HT-041/R1', 'HT-041/R2', 'HT-041/R3'])
  })

  it('R3 登记时沿用未变地点的核准，改动的验收期限回到待核准', () => {
    // R1 的地点与期限均经核准
    approveSection(docket, keys[0], 'delivery-place', '值班审核人', T)
    approveSection(docket, keys[0], 'acceptance-term', '值班审核人', T)
    // 重新登记一个接续 R1 的 R2/R3 链，验证继承逻辑
    const fresh = newDocket()
    const [p1, p2, p3] = dutyPackets()
    register(fresh, p1, T)
    approveSection(fresh, keys[0], 'delivery-place', '值班审核人', T)
    approveSection(fresh, keys[0], 'acceptance-term', '值班审核人', T)
    register(fresh, p2, LATER)
    const r2 = fresh.reviews.find(item => packetKey(item.packet) === keys[1])!
    expect(r2.approvals.some(item => item.sectionId === 'delivery-place')).toBe(true)
    expect(r2.approvals.some(item => item.sectionId === 'acceptance-term')).toBe(false)
    register(fresh, p3, LATER)
    const r3 = fresh.reviews.find(item => packetKey(item.packet) === keys[2])!
    expect(r3.approvals.map(item => item.sectionId)).toEqual(['delivery-place'])
  })

  it('路径一：R2 核对后 R3 撤下期限，可先实发不含期限的地点件，再补发期限件', () => {
    // R1、R2 地点与期限分别核准
    for (const key of [keys[0], keys[1]]) {
      approveSection(docket, key, 'delivery-place', '值班审核人', T)
      approveSection(docket, key, 'acceptance-term', '值班审核人', T)
    }
    // 值班前完成 R1→R2 核对
    const rcR2 = createReconciliation(docket, keys[0], keys[1], T)
    expect(reconciliationRows(docket, rcR2).map(row => row.id).sort()).toEqual(['acceptance-term', 'delivery-place'])

    // R3 出现后，地点仍获准、新期限待核准
    approveSection(docket, keys[2], 'delivery-place', '值班审核人', T)
    const rcR3 = createReconciliation(docket, keys[1], keys[2], LATER)
    const rows = reconciliationRows(docket, rcR3)
    const term = rows.find(row => row.id === 'acceptance-term')!
    expect(term.kind).toBe('仍获准')
    expect(term.changed).toBe(true)
    expect(term.approval).toBeNull()

    // 旧 R2 核对已不能沿用
    expect(reconciliationUsable(docket, rcR2)).toBe(false)
    expect(reconciliationUsable(docket, rcR3)).toBe(true)

    // 从 R3 核对实发地点件：不含期限
    const firstRef = issueFromReconciliation(docket, rcR3.id, LATER)
    expect(firstRef).toBe('HT-041/R3')
    const first = docket.deliveries.find(item => item.copy.reference === firstRef)!
    expect(first.copy.sections.map(section => section.id)).toEqual(['delivery-place'])
    expect(first.copy.sections.every(section => section.scope === '对方可阅')).toBe(true)
    expect(rcR3.deliveries).toContain(firstRef)

    // 班内核准 R3 新期限后补发，同一首件版本、新引用后缀
    approveSection(docket, keys[2], 'acceptance-term', '值班审核人', LATER)
    const secondRef = issueFromReconciliation(docket, rcR3.id, LATER)
    expect(secondRef).toBe('HT-041/R3#2')
    const second = docket.deliveries.find(item => item.copy.reference === secondRef)!
    expect(second.copy.sections.map(section => section.id)).toEqual(['acceptance-term'])
    // 两份交付件都不含内部段落
    for (const delivery of docket.deliveries) {
      expect(delivery.copy.sections.some(section => section.scope === '仅供经办')).toBe(false)
    }
  })

  it('路径二：把原核对转为 R3 核对，核准新期限后当班实发合件', () => {
    for (const key of [keys[0], keys[1]]) {
      approveSection(docket, key, 'delivery-place', '值班审核人', T)
      approveSection(docket, key, 'acceptance-term', '值班审核人', T)
    }
    const rc = createReconciliation(docket, keys[0], keys[1], T)
    approveSection(docket, keys[2], 'delivery-place', '值班审核人', T)

    // R3 出现后原核对不可沿用，转核对
    expect(reconciliationUsable(docket, rc)).toBe(false)
    convertReconciliation(docket, rc.id, keys[2], LATER)
    expect(rc.targetKey).toBe(keys[2])
    expect(rc.turns).toHaveLength(2)
    expect(rc.turns[0]).toMatchObject({ baseKey: keys[0], targetKey: keys[1] })
    expect(rc.turns[1]).toMatchObject({ baseKey: keys[1], targetKey: keys[2] })
    expect(reconciliationUsable(docket, rc)).toBe(true)

    // 新期限未核准前，合件不能发：只能发地点
    const partial = issueFromReconciliation(docket, rc.id, LATER)
    expect(docket.deliveries.find(item => item.copy.reference === partial)!.copy.sections.map(s => s.id)).toEqual(['delivery-place'])

    // 核准新期限后当班补发期限
    approveSection(docket, keys[2], 'acceptance-term', '值班审核人', LATER)
    const termRef = issueFromReconciliation(docket, rc.id, LATER)
    expect(termRef).toBe('HT-041/R3#2')
    expect(docket.deliveries.find(item => item.copy.reference === termRef)!.copy.sections.map(s => s.id)).toEqual(['acceptance-term'])
    expect(rc.deliveries).toEqual([partial, termRef])
  })

  it('过期 R2 正文不能从旧签发入口流出，待审段落不能冒充已交', () => {
    approveSection(docket, keys[1], 'delivery-place', '值班审核人', T)
    approveSection(docket, keys[1], 'acceptance-term', '值班审核人', T)
    // R3 已登记，R2 不再是最新版本
    expect(latestReview(docket, 'HT-041')?.packet.revision).toBe('R3')
    expect(() => issue(docket, keys[1], LATER)).toThrow(/替代/)
    expect(docket.deliveries).toHaveLength(0)

    // R3 期限未核准：直接签发只能产出地点件，不能夹带待审期限
    approveSection(docket, keys[2], 'delivery-place', '值班审核人', T)
    const ref = issue(docket, keys[2], LATER)
    expect(docket.deliveries.find(item => item.copy.reference === ref)!.copy.sections.map(s => s.id)).toEqual(['delivery-place'])
  })

  it('全部已交付后重复提交被拒绝，换窗口读到的仍是同一台账', () => {
    approveSection(docket, keys[2], 'delivery-place', '值班审核人', T)
    issue(docket, keys[2], LATER)
    updateDocket(storage, current => {
      current.reviews = docket.reviews
      current.deliveries = docket.deliveries
    })
    // 模拟另一窗口重新载入台账后重复点签发
    const reloaded = loadDocket(storage)
    expect(() => issue(reloaded, keys[2], LATER)).toThrow(/重复提交|未获准/)
  })

  it('重新打开核对详情可查得对照版本、核准人与本次采用的核对', () => {
    for (const key of [keys[0], keys[1]]) {
      approveSection(docket, key, 'delivery-place', '值班审核人', T)
      approveSection(docket, key, 'acceptance-term', '值班审核人', T)
    }
    const rc = createReconciliation(docket, keys[0], keys[1], T)
    approveSection(docket, keys[2], 'delivery-place', '值班审核人', T)
    convertReconciliation(docket, rc.id, keys[2], LATER)
    approveSection(docket, keys[2], 'acceptance-term', '值班审核人', LATER)
    const ref = issueFromReconciliation(docket, rc.id, LATER)

    // 核对审计：历次对照的两次实发、谁核准了哪段、本次交付采用哪次核对
    expect(rc.turns.map(turn => [turn.baseKey, turn.targetKey])).toEqual([[keys[0], keys[1]], [keys[1], keys[2]]])
    const r3 = docket.reviews.find(item => packetKey(item.packet) === keys[2])!
    const termApproval = r3.approvals.find(item => item.sectionId === 'acceptance-term')!
    expect(termApproval.approvedBy).toBe('值班审核人')
    const delivery = docket.deliveries.find(item => item.copy.reference === ref)!
    expect(delivery.reconciliationId).toBe(rc.id)
    expect(rc.deliveries).toContain(ref)
  })
})

describe('交付件与查验安全', () => {
  it('交付件保留核准段落格式，内部文字不进入文件，分件引用可被查验页读取', async () => {
    const docket = newDocket()
    const issuedAt = '2020-01-01T00:00:00.000Z'
    const [, , p3] = dutyPackets()
    register(docket, p3, issuedAt)
    approveSection(docket, packetKey(p3), 'delivery-place', '值班审核人', issuedAt)
    const ref = issue(docket, packetKey(p3), issuedAt)
    const copy = docket.deliveries[0].copy
    expect(copy.reference).toBe(ref)
    expect(copy.sections).toHaveLength(1)
    expect(copy.sections[0].format).toBe('重点')
    const reparsed = readCopy(JSON.stringify(copy))
    expect(reparsed.sections.every(section => section.scope === '对方可阅')).toBe(true)

    // 回执与分件引用一致
    const receipt = await makeReceipt(copy)
    const checked = await verifyReceipt(JSON.stringify(receipt), copy)
    recordReceipt(docket, checked)
    acknowledge(docket, ref, LATER)
    expect(() => archiveCopy(docket, ref, LATER)).not.toThrow()
  })

  it('查验页修订回传可生成后续版本，变化段落重新待核准，未变化段落沿用核准', async () => {
    const docket = newDocket()
    const [p1] = dutyPackets()
    register(docket, p1, T)
    approveSection(docket, packetKey(p1), 'delivery-place', '值班审核人', T)
    approveSection(docket, packetKey(p1), 'acceptance-term', '值班审核人', T)
    issue(docket, packetKey(p1), T)
    const copy = docket.deliveries[0].copy
    const edit = await makeReturnedEdit(copy, 'delivery-place', '交货地点：南岭一号仓月台一')
    const verified = await verifyReturnedEdit(JSON.stringify(edit), copy)
    saveReturnedEdit(docket, verified)
    const nextKey = createRevisedPacket(docket, verified, 'R2')
    const next = docket.reviews.find(item => packetKey(item.packet) === nextKey)!
    expect(next.approvals.map(item => item.sectionId)).toEqual(['acceptance-term'])
  })

  it('退回件不能再签发', () => {
    const docket = newDocket()
    const [p1] = dutyPackets()
    register(docket, p1, T)
    returnForChange(docket, packetKey(p1), '范围待补')
    expect(() => issue(docket, packetKey(p1), T)).toThrow()
  })

  it('分件签发的 #序号 引用可被查验页读取，回执按具体分件核对', async () => {
    const docket = newDocket()
    const [, , p3] = dutyPackets()
    register(docket, p3, '2020-01-01T00:00:00.000Z')
    approveSection(docket, packetKey(p3), 'delivery-place', '值班审核人', '2020-01-01T00:00:00.000Z')
    const first = issue(docket, packetKey(p3), '2020-01-01T00:00:00.000Z')
    approveSection(docket, packetKey(p3), 'acceptance-term', '值班审核人', '2020-01-01T00:00:00.000Z')
    const second = issue(docket, packetKey(p3), '2020-01-01T00:00:00.000Z')
    expect(second).toBe('HT-041/R3#2')
    const secondCopy = readCopy(JSON.stringify(docket.deliveries[1].copy))
    expect(secondCopy.reference).toBe(second)
    const receipt = await makeReceipt(secondCopy)
    // 第二件回执不能记到第一件上
    const firstCopy = docket.deliveries.find(item => item.copy.reference === first)!.copy
    await expect(verifyReceipt(JSON.stringify(receipt), firstCopy)).rejects.toThrow('不匹配')
    const checked = await verifyReceipt(JSON.stringify(receipt), secondCopy)
    expect(checked.reference).toBe(second)
  })
})

describe('旧台账迁移', () => {
  it('没有核对与核准字段的旧数据可正常载入，已签发件视为段落均已交付', () => {
    const storage = memoryStorage()
    const legacy = {
      reviews: [{ packet: dutyPackets()[0], state: '已签发', reason: '' }],
      deliveries: [{
        copy: {
          reference: 'HT-041/R1', documentId: 'HT-041', revision: 'R1', counterparty: '北岭设备合作方',
          sections: counterpartySections(dutyPackets()[0]), issuedAt: T,
        },
        acknowledgedAt: null, archivedAt: null,
      }],
      replies: [], dispatches: [],
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(legacy))
    const docket = loadDocket(storage)
    expect(docket.reconciliations).toEqual([])
    expect(docket.reviews[0].approvals).toEqual([])
    expect(docket.reviews[0].deliveredSectionIds.sort()).toEqual(['acceptance-term', 'delivery-place'])
    expect(docket.deliveries[0].reconciliationId).toBeNull()
  })
})
