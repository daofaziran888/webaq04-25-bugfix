import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'fiber-patrol-desk:entries'

export const STORAGE_WRITE_REJECTED =
  '本地存储写入被浏览器拒绝，本次操作未保存，请检查存储空间或权限后重试'

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 浏览器拒绝写入时使用独立错误类型，调用方据此区分「业务不合法」与「没有落盘」。
 */
export class LocalWriteRejected extends Error {
  constructor(message = STORAGE_WRITE_REJECTED) {
    super(message)
    this.name = 'LocalWriteRejected'
  }
}

type ReadResult = {
  rows: Record<string, EntryRow[]>
  persisted: boolean
}

function hasStorage(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return !!window.localStorage
  } catch {
    return false
  }
}

/** 读取浏览器里真正持久化的内容，不写任何东西（无持久层的环境回退到内存）。 */
function readPersisted(): ReadResult {
  const fallback = clone(SEED_ROWS)
  if (!hasStorage()) {
    // 纯 Node（单元测试）或浏览器完全没有 localStorage 时，退化为进程内内存语义。
    return { rows: cache ?? fallback, persisted: false }
  }
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return { rows: fallback, persisted: false }
  }
  if (!raw) {
    return { rows: fallback, persisted: false }
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { rows: { ...fallback, ...parsed }, persisted: true }
  } catch {
    return { rows: fallback, persisted: false }
  }
}

/** 只把已经成功写进 localStorage 的内容当作事实；失败时抛出，不污染内存缓存。 */
function writePersisted(rows: Record<string, EntryRow[]>): void {
  // 非浏览器环境（例如单元测试）没有持久层，退化为内存语义。
  if (typeof window === 'undefined') {
    return
  }
  // 浏览器里禁用存储、无痕配额或拒绝访问时，同样视为「没有落盘」，不能假装成功。
  if (!hasStorage()) {
    throw new LocalWriteRejected()
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch {
    throw new LocalWriteRejected()
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    const { rows, persisted } = readPersisted()
    if (!persisted) {
      // 首次打开时尽力播种；浏览器拒绝写入也不影响本次只读浏览。
      try {
        writePersisted(rows)
      } catch {
        // 忽略：后续真正提交时会再次尝试并给出明确错误。
      }
    }
    cache = rows
  }
  return cache
}

/** 从浏览器实际持久化的内容重新水合，用于刷新页面、跨标签页同步和归档受理前的核对。 */
export function refreshRows(key: string): EntryRow[] {
  cache = readPersisted().rows
  return cache[key] ?? []
}

/** 重新水合并返回全部模块的行，概览等聚合视图与列表共用同一份事实。 */
export function refreshAllRows(): Record<string, EntryRow[]> {
  cache = readPersisted().rows
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

/**
 * 原子保存：先把合并后的完整数据真正写进 localStorage，成功后才更新缓存。
 * 这样浏览器拒写时，列表、导出和刷新后的详情都仍读到旧的已持久化状态。
 */
export function saveRows(key: string, rows: EntryRow[]): void {
  const latest = readPersisted().rows
  const next = { ...latest, [key]: rows }
  writePersisted(next)
  cache = next
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      cache = null
    }
  })
}
