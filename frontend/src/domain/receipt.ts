/**
 * 巡线报告签出 ↔ 资料归档受理
 *
 * 报告只有在浏览器里真正落盘成「已确认」后才产生签出；
 * 资料归档的预收登记只能凭实际已持久的签出受理，草稿不能作为归档依据。
 *
 * 这些字段写在同一条记录的可选属性里，随 localStorage 一起原子持久化，
 * 刷新、重开浏览器以及从已打开的详情页继续办理时读到的都是同一份事实。
 */

import { refreshRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const REPORT_MODULE = 'report'
export const ARCHIVE_MODULE = 'archive'

/** 签出编号、时间、版本、经办人 */
export interface CheckoutInfo {
  token: string
  time: string
  version: number
  by: string
  synthetic: boolean
}

/** 归档一侧的受理阶段 */
export type ArchiveStage =
  | '待预收'
  | '预收（报告仍为草稿，不可受理）'
  | '预收（报告未确认，不可受理）'
  | '已签出待受理'
  | '已退回待回送'
  | '已回送待受理'
  | '已签收'

const REPORT_CODE = /^R-\d+$/i
const ANY_REPORT_CODE = /R-\d+/i
const ARCHIVE_CODE = /^A-\d+$/i

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function rowValues(row: EntryRow): string[] {
  return Object.entries(row)
    .filter(([key]) => !['id', 'status', 'pending', 'abnormal'].includes(key))
    .map(([, value]) => text(value))
    .filter(Boolean)
}

/** 报告的业务编号：优先显式 R-号；无 R-号时退回登记编号，最后按记录编号兜底。 */
export function reportCode(row: EntryRow): string {
  const values = rowValues(row)
  const explicit = values.find((value) => REPORT_CODE.test(value))
  if (explicit) return explicit.toUpperCase()
  const registered = text(row['登记编号'])
  if (registered) return registered
  return `R-${row.id}`
}

/** 档案的业务编号 */
export function archiveCode(row: EntryRow): string {
  const explicit = rowValues(row).find((value) => ARCHIVE_CODE.test(value))
  return explicit || text(row['档案编号']) || `A-${row.id}`
}

/**
 * 归档记录指向的报告号。
 * 预收登记可能把报告号写在回执、附注、登记编号或资料名里，这些位置都要认。
 * 只有档案本身是 A-序号登记时，才按同一序号兜底配对（A-31 ↔ R-31），
 * 避免把无关的旧档案错配到同 id 的报告。
 */
export function archiveReportCode(row: EntryRow, reports: EntryRow[] = refreshRows(REPORT_MODULE)): string | undefined {
  for (const value of rowValues(row)) {
    if (REPORT_CODE.test(value)) return value
  }
  for (const value of rowValues(row)) {
    const match = value.match(ANY_REPORT_CODE)
    if (match) return match[0].toUpperCase()
  }
  const registered = text(row['登记编号'])
  if (registered) {
    const byRegistration = reports.find((item) => reportCode(item) === registered)
    if (byRegistration) return registered
  }
  const serial = archiveCode(row).match(/^A-(\d+)$/i)
  if (serial) {
    const byId = reports.find((item) => Number(item.id) === Number(serial[1]))
    if (byId) return reportCode(byId)
  }
  return undefined
}

export function findReportByCode(code: string, rows: EntryRow[] = refreshRows(REPORT_MODULE)): EntryRow | undefined {
  const wanted = code.trim().toUpperCase()
  return rows.find((row) => {
    if (reportCode(row).toUpperCase() === wanted) return true
    if (rowValues(row).some((value) => value.toUpperCase() === wanted)) return true
    const suffix = wanted.match(/^R-(\d+)$/i)
    return !!suffix && Number(row.id) === Number(suffix[1])
  })
}

export function findArchiveByCode(
  code: string,
  rows: EntryRow[] = refreshRows(ARCHIVE_MODULE),
): EntryRow | undefined {
  const wanted = code.trim().toUpperCase()
  return rows.find((row) => {
    if (archiveCode(row).toUpperCase() === wanted) return true
    if (rowValues(row).some((value) => value.toUpperCase() === wanted)) return true
    const suffix = wanted.match(/^A-(\d+)$/i)
    return !!suffix && Number(row.id) === Number(suffix[1])
  })
}

/** 查找一条报告对应的全部归档登记（预收、退回、签收）。 */
export function archivesForReport(
  code: string,
  rows: EntryRow[] = refreshRows(ARCHIVE_MODULE),
): EntryRow[] {
  const wanted = code.trim().toUpperCase()
  return rows.filter((row) => {
    const linked = archiveReportCode(row)
    if (linked && linked.toUpperCase() === wanted) return true
    return rowValues(row).some((value) => value.toUpperCase() === wanted)
  })
}

/**
 * 报告的签出。只有「已确认」的报告才有可归档签出。
 * 历史已确认记录若来自旧登记、没有签出字段，则按原登记保留为历史签出，
 * 草稿/待确认/已撤回一律没有签出。
 */
export function checkoutOf(row: EntryRow | undefined): CheckoutInfo | undefined {
  if (!row || row.status !== '已确认') return undefined
  const token = text(row['签出编号'])
  const time = text(row['签出时间'])
  if (token || time) {
    return {
      token: token || `${reportCode(row)}-LEGACY`,
      time,
      version: Number(row['签出版本']) || 1,
      by: text(row['签出人']) || text(row['负责人']) || '报告员',
      synthetic: false,
    }
  }
  return {
    token: `${reportCode(row)}-LEGACY`,
    time: text(row['确认时间']),
    version: Number(row['生效版本']) || 1,
    by: text(row['负责人']) || '报告员',
    synthetic: true,
  }
}

/** 报告是否已有可归档的持久签出 */
export function hasPersistedCheckout(code: string): boolean {
  const report = findReportByCode(code, refreshRows(REPORT_MODULE))
  return !!checkoutOf(report)
}

export function findLinkedReport(
  archiveRow: EntryRow,
  reports: EntryRow[] = refreshRows(REPORT_MODULE),
): EntryRow | undefined {
  const code = archiveReportCode(archiveRow, reports)
  return code ? findReportByCode(code, reports) : undefined
}

/** 归档记录是否已有真正的签收回执（含历史已签收记录）。 */
export function archiveReceipt(row: EntryRow): {
  signed: boolean
  receiptNo: string
  receiptTime: string
  checkoutToken: string
  checkoutTime: string
  legacy: boolean
} {
  const signed = row.status === '已确认'
  return {
    signed,
    receiptNo: text(row['回执编号']),
    receiptTime: text(row['回执时间']) || text(row['归档日期']),
    checkoutToken: text(row['签收签出编号']),
    checkoutTime: text(row['签收签出时间']),
    legacy: signed && !text(row['回执编号']) && !text(row['签收签出编号']),
  }
}

/** 归档一侧当前阶段，全部由「实际已持久化」的报告状态决定。 */
export function archiveStage(row: EntryRow, report?: EntryRow): ArchiveStage {
  if (row.status === '已确认') return '已签收'
  if (row.status === '已撤回') {
    return text(row['回送签出编号']) ? '已回送待受理' : '已退回待回送'
  }
  if (text(row['回送签出编号'])) return '已回送待受理'
  if (!report) return '待预收'
  if (report.status === '草稿') return '预收（报告仍为草稿，不可受理）'
  if (report.status !== '已确认') return '预收（报告未确认，不可受理）'
  return '已签出待受理'
}

export function canAcceptArchive(row: EntryRow, report?: EntryRow): boolean {
  if (row.status === '已确认') return true
  const checkout = checkoutOf(report)
  if (!checkout) return false
  if (row.status === '已撤回' && !text(row['回送签出编号'])) {
    const returned = text(row['退回签出编号'])
    return !!checkout.token && checkout.token !== returned
  }
  return true
}

export interface ArchiveTodoItem {
  archiveId: number
  archiveCode: string
  reportCode: string
  reportStatus: string
  materialName: string
  stage: ArchiveStage
  canAccept: boolean
  checkout?: CheckoutInfo
}

/** 归档待办：从持久化数据重新读取，和巡线报告工作台看到的是同一份结果。 */
export function listArchiveTodos(): ArchiveTodoItem[] {
  const archives = refreshRows(ARCHIVE_MODULE)
  const reports = refreshRows(REPORT_MODULE)
  return archives
    .map((row) => {
      const code = archiveReportCode(row, reports)
      const report = code ? findReportByCode(code, reports) : undefined
      return {
        archiveId: Number(row.id),
        archiveCode: archiveCode(row),
        reportCode: code ?? '—',
        reportStatus: report?.status ?? '无对应报告',
        materialName: text(row['资料名']) || text(row['附注']),
        stage: archiveStage(row, report),
        canAccept: canAcceptArchive(row, report),
        checkout: checkoutOf(report),
      }
    })
    .sort((a, b) => a.archiveId - b.archiveId)
}

/** 回执上展示的「实际签出」信息：先读回执落盘值，再读报告当前签出。 */
export function receiptCheckout(row: EntryRow, report?: EntryRow): CheckoutInfo | undefined {
  const receiptToken = text(row['签收签出编号'])
  if (receiptToken) {
    return {
      token: receiptToken,
      time: text(row['签收签出时间']),
      version: Number(row['签收签出版本']) || 1,
      by: text(row['签收人']) || text(row['负责人']) || '归档员',
      synthetic: false,
    }
  }
  return checkoutOf(report)
}
