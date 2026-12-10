import { MODULE_BY_KEY } from '@/data/modules'
import {
  LocalWriteRejected,
  refreshAllRows,
  refreshRows,
  resetRows,
  saveRows,
} from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import {
  archiveCode,
  archiveReceipt,
  archiveReportCode,
  archiveStage,
  findArchiveByCode,
  findReportByCode,
  listArchiveTodos,
  reportCode,
  receiptCheckout,
} from '@/domain/receipt'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚', '退回']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

/** 列表始终读取浏览器实际持久化的内容，避免拒写后的内存假状态混进查询与导出。 */
export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(refreshRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function getEntry(key: string, id: number): EntryRow | undefined {
  return refreshRows(key).find((row) => Number(row.id) === Number(id))
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = refreshRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  try {
    saveRows(key, [...rows, entry])
  } catch (error) {
    if (error instanceof LocalWriteRejected) {
      return { ok: false, message: error.message, rows: refreshRows(key), persisted: false }
    }
    throw error
  }
  return { ok: true, message: `${meta.entity}已登记`, rows: refreshRows(key), persisted: true }
}

function nowIso(): string {
  return new Date().toISOString()
}

function stamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/**
 * 报告提交并真正落盘后生成签出。签出编号按报告号与版本递增，
 * 同一条报告已有签出时保持原签出，不会产生第二笔。
 */
function issueReportCheckout(row: EntryRow): Record<string, string | number> {
  const previous = Number(row['签出版本']) || 0
  const version = previous + 1
  const code = reportCode(row)
  const at = nowIso()
  return {
    签出编号: `${code}-CO-${version}-${stamp(new Date(at))}`,
    签出时间: at,
    签出版本: version,
    签出人: String(row['负责人'] || '报告员'),
    确认时间: at,
  }
}

function archiveReceiptFields(row: EntryRow, report: EntryRow, checkoutBy: string): Record<string, string | number> {
  const checkout = receiptCheckout(row, report)
  const receiptNo = String(row['回执编号'] || `${archiveCode(row)}-RC-${stamp()}`)
  return {
    // 预收登记回执号要保留原登记；首次签收才生成新的回执编号并另记签收序列。
    回执编号: receiptNo,
    预收登记回执编号: String(row['回执编号'] || receiptNo),
    回执时间: nowIso(),
    回执报告号: reportCode(report),
    签收签出编号: checkout?.token ?? '',
    签收签出时间: checkout?.time ?? '',
    签收签出版本: checkout?.version ?? 1,
    签收人: checkoutBy,
    受理阶段: '已签收',
  }
}

type StepResult = { rows: EntryRow[]; message: string; row: EntryRow }

function findIndex(rows: EntryRow[], id: number): number {
  return rows.findIndex((row) => Number(row.id) === Number(id))
}

function updateReportAction(rows: EntryRow[], index: number, action: string, target: string): StepResult {
  const row = rows[index]
  if (action === '提交报告') {
    // 已确认的报告保持原签出；重复提交（含并发重试）不产生第二笔签出。
    if (row.status === '已确认' && String(row['签出编号'] || '').trim()) {
      return { rows, message: `巡线报告已确认，沿用原签出「${row['签出编号']}」`, row }
    }
    const updated: EntryRow = { ...row, status: '已确认', pending: false, abnormal: false, ...issueReportCheckout(row) }
    const next = [...rows]
    next[index] = updated
    return { rows: next, message: `巡线报告已提交报告，当前状态「已确认」，签出「${updated['签出编号']}」`, row: updated }
  }
  const lastStatus = '已撤回'
  const updated: EntryRow = {
    ...row,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  return { rows: next, message: `巡线报告已${action}，当前状态「${target}」`, row: updated }
}

function updateArchiveAction(
  rows: EntryRow[],
  index: number,
  action: string,
  target: string,
  reports: EntryRow[],
): StepResult | { reject: string } {
  const row = rows[index]
  const linkedCode = archiveReportCode(row, reports)
  const report = linkedCode ? findReportByCode(linkedCode, reports) : undefined

  // 已签收的归档回执按原登记保留，不允许被提交确认/退回/回送改回未签收。
  if (row.status === '已确认' && ['提交确认', '退回补签', '退回', '回送签出'].includes(action)) {
    return { reject: `资料归档「${archiveCode(row)}」已签收，回执按原登记可查，不能再改为「${target}」` }
  }
  if (action === '登记归档' || action === '受理归档') {
    if (row.status === '已确认') {
      return { rows, message: `资料归档「${archiveCode(row)}」已签收，无需重复受理`, row }
    }
    if (!linkedCode || !report) {
      return { reject: `资料归档「${archiveCode(row)}」没有可核对报告号的预收登记，不能受理` }
    }
    // 以报告实际已持久化的状态为准，草稿绝不能作为归档依据。
    if (report.status !== '已确认') {
      return {
        reject: `报告${linkedCode}在浏览器中仍是「${report.status}」，没有已持久化的签出，资料归档不能受理；请报告员先提交报告或从已打开的预收登记发起退回`,
      }
    }
    const checkout = receiptCheckout(row, report)
    if (row.status === '已撤回' && !String(row['回送签出编号'] || '').trim()) {
      // 真实退回后，只有报告员产生了与退回时不同的新签出，才允许归档端直接同步受理。
      const returnedToken = String(row['退回签出编号'] || '').trim()
      const currentToken = String(report['签出编号'] || '').trim()
      if (!currentToken || currentToken === returnedToken) {
        return {
          reject: `资料归档「${archiveCode(row)}」已退回，需由报告员沿用该登记回送报告${linkedCode}的新签出后再受理`,
        }
      }
    }
    if (!checkout) {
      return { reject: `报告${linkedCode}未持有可归档签出，资料归档不能受理` }
    }
    const updated: EntryRow = {
      ...row,
      status: '已确认',
      pending: false,
      abnormal: false,
      ...archiveReceiptFields(row, report, String(row['负责人'] || '归档员')),
      受理阶段: '已签收',
      登记编号: String(row['登记编号'] || linkedCode),
    }
    const next = [...rows]
    next[index] = updated
    return {
      rows: next,
      message: `资料归档「${archiveCode(row)}」已受理报告${linkedCode}的签出「${checkout.token}」`,
      row: updated,
    }
  }

  if (action === '退回' || action === '退回补签') {
    const updated: EntryRow = {
      ...row,
      status: '已撤回',
      pending: false,
      abnormal: true,
      退回时间: nowIso(),
      退回人: String(row['负责人'] || '归档员'),
      退回报告号: linkedCode ?? '',
      退回原因: '预收材料与报告实际签出不一致，退回报告员补签',
      受理阶段: '已退回待回送',
      // 记录退回时的签出，作为「是否出现新签出」的判断依据。
      退回签出编号: String(report?.['签出编号'] || ''),
    }
    delete updated['回送签出编号']
    delete updated['回送签出时间']
    delete updated['回送签出版本']
    const next = [...rows]
    next[index] = updated
    return { rows: next, message: `资料归档「${archiveCode(row)}」已退回，等待报告员回送新签出`, row: updated }
  }

  if (action === '回送签出') {
    if (!report || report.status !== '已确认') {
      return { reject: `报告${linkedCode ?? '（未关联）'}尚未确认并签出，无法回送` }
    }
    const checkout = receiptCheckout(row, report)
    if (!checkout) return { reject: `报告${linkedCode}没有已持久化的签出，无法回送` }
    const updated: EntryRow = {
      ...row,
      status: '待确认',
      pending: true,
      abnormal: false,
      回送签出编号: checkout.token,
      回送签出时间: checkout.time,
      回送签出版本: checkout.version,
      回送时间: nowIso(),
      回送人: String(row['负责人'] || '报告员'),
      受理阶段: '已回送待受理',
    }
    const next = [...rows]
    next[index] = updated
    return {
      rows: next,
      message: `资料归档「${archiveCode(row)}」已回送报告${linkedCode}的签出「${checkout.token}」，可继续受理`,
      row: updated,
    }
  }

  const lastStatus = '已撤回'
  const updated: EntryRow = {
    ...row,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  return { rows: next, message: `资料归档已${action}，当前状态「${target}」`, row: updated }
}

export function runAction(key: string, ref: number | string, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }

  // 每次都从浏览器实际持久化的内容出发，避免缓存里的假状态参与流转。
  const rows = refreshRows(key)
  const resolved = resolveId(key, ref)
  if (!resolved) {
    return { ok: false, message: `没有找到「${ref}」对应的${meta.entity}` }
  }
  const index = findIndex(rows, resolved.id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${resolved.id} 的${meta.entity}` }
  }

  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || refreshRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }

  let step: StepResult | { reject: string }
  if (key === 'report') {
    step = updateReportAction(rows, index, action, target)
  } else if (key === 'archive') {
    step = updateArchiveAction(rows, index, action, target, refreshRows('report'))
  } else {
    const lastStatus = meta.statuses[meta.statuses.length - 1]
    const updated: EntryRow = {
      ...rows[index],
      status: target,
      pending: target !== lastStatus && target !== '已确认',
      abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
    }
    const next = [...rows]
    next[index] = updated
    step = { rows: next, message: `${meta.entity}已${action}，当前状态「${target}」`, row: updated }
  }

  if ('reject' in step) {
    return { ok: false, message: step.reject, rows: refreshRows(key), persisted: false }
  }

  try {
    saveRows(key, step.rows)
  } catch (error) {
    if (error instanceof LocalWriteRejected) {
      // 拒写时返回的仍是浏览器里实际持久化的旧记录，界面据此显示草稿并允许重试。
      return {
        ok: false,
        message: `${error.message}；当前${meta.entity}仍为「${rows[index].status}」，本次操作未生效`,
        rows: refreshRows(key),
        persisted: false,
      }
    }
    throw error
  }

  return { ok: true, message: step.message, rows: refreshRows(key), persisted: true }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  // 导出只认已持久化内容：浏览器拒写后的确认不会出现在文件里。
  for (const row of filterRows(refreshRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `﻿${lines.join('\n')}` }
}

/** 导出单条已持久化记录（详情页按记录 id 精确导出，避免报告号只写在附注时漏配）。 */
export function exportEntryById(
  key: string,
  id: number | string,
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  const row = resolveId(key, id)
  if (row) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}-${id}.csv`, content: `﻿${lines.join('\n')}` }
}

export function downloadEntryById(key: string, id: number | string): void {
  const { filename, content } = exportEntryById(key, id)
  saveCsv(filename, content)
}

function saveCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  saveCsv(filename, content)
}

export function loadOverview(): OverviewResult {
  // 概览与列表共用同一份持久化事实。
  const rows = refreshAllRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}

function resolveId(key: string, ref: number | string): EntryRow | undefined {
  const rows = refreshRows(key)
  const asNumber = Number(ref)
  if (Number.isInteger(asNumber) && asNumber > 0) {
    const byId = rows.find((item) => Number(item.id) === asNumber)
    if (byId) return byId
  }
  const wanted = String(ref).trim().toUpperCase()
  if (!wanted) return undefined
  if (key === 'report') {
    return rows.find((row) => {
      if (reportCode(row).toUpperCase() === wanted) return true
      return Object.values(row).some((value) => String(value).trim().toUpperCase() === wanted)
    })
  }
  if (key === 'archive') {
    return rows.find((row) => {
      if (archiveCode(row).toUpperCase() === wanted) return true
      return Object.values(row).some((value) => String(value).trim().toUpperCase() === wanted)
    })
  }
  return undefined
}

export function getReportDetail(ref: number | string) {
  const reports = refreshRows('report')
  const row = resolveId('report', ref)
  if (!row) return undefined
  const code = reportCode(row)
  // 关联归档按报告号核对，包含预收、退回和已签收等历史登记。
  const related = refreshRows('archive').filter((archive) => {
    const linked = archiveReportCode(archive, reports)
    if (linked && linked.toUpperCase() === code.toUpperCase()) return true
    return Object.values(archive).some((value) => String(value).trim().toUpperCase() === code.toUpperCase())
  })
  return {
    row,
    code,
    related,
    path: `/report/${row.id}`,
  }
}

export function getArchiveDetail(ref: number | string) {
  const row = resolveId('archive', ref)
  if (!row) return undefined
  const code = archiveCode(row)
  const reports = refreshRows('report')
  const linkedCode = archiveReportCode(row, reports)
  const report = linkedCode ? findReportByCode(linkedCode, reports) : undefined
  return {
    row,
    code,
    reportCode: linkedCode ?? '',
    report,
    receipt: archiveReceipt(row),
    receiptCheckout: receiptCheckout(row, report),
    stage: archiveStage(row, report),
  }
}

// 工作台与归档详情共用同一套从持久化数据派生的视图，避免两处口径分叉。
export {
  archiveCode,
  archiveReportCode,
  findArchiveByCode,
  findReportByCode,
  listArchiveTodos,
  reportCode,
} from '@/domain/receipt'
