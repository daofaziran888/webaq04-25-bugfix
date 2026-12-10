// @ts-nocheck
/**
 * 拒写与交付链路回归测试：
 * - 浏览器拒绝 localStorage 写入时，列表/导出/详情必须停在真正的草稿
 * - 撤掉拒写后重试，查询结果与重新打开工作台读到的持久结果一致
 * - 归档只认报告实际持久化的签出；已打开的 A-31 可同步继续受理或真实退回后回送
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SEED = {
  report: [
    {
      id: 31,
      status: '草稿',
      pending: true,
      abnormal: false,
      巡线日期: '2026-12-01',
      区段编号: 'SEGM-0031',
      发现问题: '标识缺失',
      登记编号: 'R-31',
      负责人: '张巡',
      生效版本: '1',
      附注: 'R-31',
    },
  ],
  archive: [
    {
      id: 31,
      status: '待确认',
      pending: true,
      abnormal: false,
      档案编号: 'A-31',
      归档日期: '2026-12-01',
      档案类型: '巡线报告',
      登记编号: 'A-31',
      负责人: '李档',
      生效版本: '1',
      附注: '资料名：FT-31 巡线草稿；登记回执：报告号 R-31',
      资料名: 'FT-31 巡线草稿',
      回执编号: 'A-31-RC-SEED',
      回执报告号: 'R-31',
    },
  ],
}

function installWindow(seed) {
  const store = new Map()
  store.set('fiber-patrol-desk:entries', JSON.stringify(seed))
  const listeners = new Map()
  const fake = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key),
    },
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
    dispatchEvent: () => true,
  }
  vi.stubGlobal('window', fake)
  return { store, listeners }
}

async function freshService() {
  vi.resetModules()
  return import('@/api/local-service')
}

describe('浏览器拒写时报告确认与资料归档交付', () => {
  let storage

  beforeEach(() => {
    storage = installWindow(JSON.parse(JSON.stringify(SEED)))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('拒写后列表、查询、导出都仍是草稿', async () => {
    const service = await freshService()
    const original = window.localStorage.setItem
    window.localStorage.setItem = () => {
      throw new DOMException('QuotaExceededError')
    }
    const result = service.runAction('report', 31, '提交报告')
    expect(result.ok).toBe(false)
    expect(result.persisted).toBe(false)

    const listed = service.listEntries('report', { 登记编号: 'R-31' })
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0].status).toBe('草稿')

    const exported = service.exportEntries('report', { 登记编号: 'R-31' })
    expect(exported.content).not.toContain('已确认')
    expect(exported.content).toContain('草稿')

    const detail = service.getReportDetail('R-31')
    expect(detail.row.status).toBe('草稿')

    // 持久层没有被污染，重新打开同样的草稿。
    const persisted = JSON.parse(storage.store.get('fiber-patrol-desk:entries'))
    expect(persisted.report[0].status).toBe('草稿')
    expect(persisted.report[0]['签出编号']).toBeUndefined()
    window.localStorage.setItem = original
  })

  it('撤掉拒写后原页重试，查询结果等于重新打开工作台的持久结果', async () => {
    const service = await freshService()
    window.localStorage.setItem = () => {
      throw new DOMException('QuotaExceededError')
    }
    service.runAction('report', 31, '提交报告')

    // 同一会话里恢复写入，直接重试。
    vi.unstubAllGlobals()
    const again = installWindow(JSON.parse(storage.store.get('fiber-patrol-desk:entries')))
    storage = again
    const retry = service.runAction('report', 31, '提交报告')
    expect(retry.ok).toBe(true)
    expect(retry.persisted).toBe(true)

    const queried = service.listEntries('report', { 登记编号: 'R-31' })
    expect(queried.items[0].status).toBe('已确认')
    const checkout = service.getReportDetail('R-31').row['签出编号']
    expect(checkout).toBeTruthy()

    // 重新打开工作台：新模块实例读持久化，结果一致。
    const reopened = await freshService()
    const opened = reopened.listEntries('report', { 登记编号: 'R-31' })
    expect(opened.items[0].status).toBe('已确认')
    expect(opened.items[0]['签出编号']).toBe(checkout)
  })

  it('拒绝写入归档受理：草稿不能成为归档依据', async () => {
    const service = await freshService()
    const result = service.runAction('archive', 31, '受理归档')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('草稿')
    expect(service.getArchiveDetail('A-31').row.status).toBe('待确认')
  })

  it('报告员补签后，归档员从已打开的 A-31 直接受理并同步实际签出', async () => {
    const service = await freshService()
    // 归档员先打开 A-31 详情
    const openedBefore = service.getArchiveDetail('A-31')
    expect(openedBefore.report.status).toBe('草稿')
    expect(openedBefore.receiptCheckout).toBeUndefined()

    // 报告员在另一个上下文里补签（同一持久层）
    service.runAction('report', 31, '提交报告')
    const reportAfter = service.getReportDetail('R-31').row
    expect(reportAfter.status).toBe('已确认')

    // 归档员不刷新详情直接点受理，服务端按实际持久化签出核对。
    const accepted = service.runAction('archive', 31, '受理归档')
    expect(accepted.ok).toBe(true)
    const detail = service.getArchiveDetail('A-31')
    expect(detail.row.status).toBe('已确认')
    expect(detail.receipt.receiptNo).toBeTruthy()
    expect(detail.receipt.checkoutToken).toBe(reportAfter['签出编号'])
    expect(detail.receipt.checkoutTime).toBe(reportAfter['签出时间'])
    expect(detail.row['回执报告号']).toBe('R-31')

    // 待办与详情一致
    const todo = service
      .listArchiveTodos()
      .find((item) => item.archiveCode === 'A-31')
    expect(todo.stage).toBe('已签收')
    expect(todo.checkout.token).toBe(reportAfter['签出编号'])
  })

  it('报告员退回后重复提交不产生第二笔签出，需沿用 A-31 回送后再受理', async () => {
    const service = await freshService()
    const first = service.runAction('report', 31, '提交报告')
    const firstToken = first.rows.find((r) => r.id === 31)['签出编号']

    service.runAction('archive', 31, '退回补签')
    expect(service.getArchiveDetail('A-31').stage).toBe('已退回待回送')

    // 已确认报告重复提交沿用原签出，只生效一笔
    const again = service.runAction('report', 31, '提交报告')
    const againToken = again.rows.find((r) => r.id === 31)['签出编号']
    expect(againToken).toBe(firstToken)

    // 未回送前归档端不能直接受理
    const blocked = service.runAction('archive', 31, '受理归档')
    expect(blocked.ok).toBe(false)
    expect(blocked.message).toContain('回送')

    const resent = service.runAction('archive', 31, '回送签出')
    expect(resent.ok).toBe(true)
    const accepted = service.runAction('archive', 31, '受理归档')
    expect(accepted.ok).toBe(true)
    const detail = service.getArchiveDetail('A-31')
    expect(detail.row.status).toBe('已确认')
    expect(detail.receipt.checkoutToken).toBe(firstToken)
    expect(detail.receipt.checkoutTime).toBe(service.getReportDetail('R-31').row['签出时间'])
    expect(detail.row['回执报告号']).toBe('R-31')
  })

  it('退回后回送新签出再受理，回执记录真实签出时间与报告号', async () => {
    const service = await freshService()
    service.runAction('report', 31, '提交报告')

    const returned = service.runAction('archive', 31, '退回补签')
    expect(returned.ok).toBe(true)
    expect(service.getArchiveDetail('A-31').stage).toBe('已退回待回送')
    // 退回不允许直接受理
    const blocked = service.runAction('archive', 31, '受理归档')
    expect(blocked.ok).toBe(false)

    const resent = service.runAction('archive', 31, '回送签出')
    expect(resent.ok).toBe(true)
    expect(service.getArchiveDetail('A-31').stage).toBe('已回送待受理')

    const accepted = service.runAction('archive', 31, '受理归档')
    expect(accepted.ok).toBe(true)
    const detail = service.getArchiveDetail('A-31')
    expect(detail.row.status).toBe('已确认')
    expect(detail.receipt.checkoutToken).toBe(service.getReportDetail('R-31').row['签出编号'])
    expect(detail.receipt.reportCode ?? detail.row['回执报告号']).toBe('R-31')
  })

  it('并发提交只生效一笔签出，A-31 重开能读到谁办到哪一步', async () => {
    const service = await freshService()
    const first = service.runAction('report', 31, '提交报告')
    const second = service.runAction('report', 31, '提交报告')
    const detail = service.getReportDetail('R-31')
    expect(detail.row['签出版本']).toBe(1)
    expect(detail.row['签出编号']).toBe(first.rows.find((r) => r.id === 31)['签出编号'])
    expect(second.ok).toBe(true)

    const archiveDetail = service.getArchiveDetail('A-31')
    expect(archiveDetail.report.status).toBe('已确认')
    expect(archiveDetail.stage).toBe('已签出待受理')
  })

  it('已签收后不能被提交确认/回送改回未签收', async () => {
    const service = await freshService()
    service.runAction('report', 31, '提交报告')
    const accepted = service.runAction('archive', 31, '受理归档')
    expect(accepted.ok).toBe(true)

    for (const action of ['提交确认', '回送签出', '退回补签']) {
      const blocked = service.runAction('archive', 31, action)
      expect(blocked.ok).toBe(false)
    }
    const detail = service.getArchiveDetail('A-31')
    expect(detail.row.status).toBe('已确认')
    expect(detail.receipt.receiptNo).toBeTruthy()
    expect(detail.receipt.checkoutToken).toBe(service.getReportDetail('R-31').row['签出编号'])
  })

  it('既有已签收回执按原登记可查', async () => {
    const service = await freshService()
    const signed = JSON.parse(storage.store.get('fiber-patrol-desk:entries'))
    signed.archive.push({
      id: 1,
      status: '已确认',
      pending: false,
      abnormal: false,
      档案编号: 'A-01',
      归档日期: '2026-10-01',
      档案类型: '巡线报告',
      登记编号: 'A-01',
      负责人: '王档',
      生效版本: '1',
      附注: '报告号 R-01',
      回执编号: 'A-01-RC-001',
    })
    signed.report.push({
      id: 1,
      status: '已确认',
      pending: false,
      abnormal: false,
      巡线日期: '2026-10-01',
      区段编号: 'SEGM-0001',
      发现问题: '无',
      登记编号: 'R-01',
      负责人: '赵巡',
      生效版本: '1',
      附注: 'R-01',
    })
    storage.store.set('fiber-patrol-desk:entries', JSON.stringify(signed))
    vi.resetModules()
    const reopened = await freshService()
    const legacy = reopened.getArchiveDetail('A-01')
    expect(legacy.receipt.signed).toBe(true)
    expect(legacy.receipt.receiptNo).toBe('A-01-RC-001')
    expect(legacy.reportCode).toBe('R-01')
  })
})
