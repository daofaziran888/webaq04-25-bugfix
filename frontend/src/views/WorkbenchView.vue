<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <section v-if="isArchive" class="archive-todo" data-testid="archive-todos">
      <header class="archive-todo-head">
        <h3>归档待办</h3>
        <span class="page-desc">以报告在浏览器中实际持久化的状态为准；草稿不能作为归档依据。</span>
      </header>
      <table class="data-table archive-todo-table">
        <thead>
          <tr>
            <th>档案编号</th><th>报告号</th><th>报告实际状态</th><th>资料名</th><th>受理阶段</th><th>实际签出</th><th>办理</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in archiveTodos"
            :key="item.archiveId"
            :data-testid="`archive-todo-${item.archiveId}`"
            :data-stage="item.stage"
          >
            <td><RouterLink :to="`/archive/${item.archiveId}`" :data-testid="`open-archive-${item.archiveId}`">{{ item.archiveCode }}</RouterLink></td>
            <td>{{ item.reportCode }}</td>
            <td>{{ item.reportStatus }}</td>
            <td>{{ item.materialName || '—' }}</td>
            <td>{{ item.stage }}</td>
            <td>{{ item.checkout ? `${item.checkout.token}（${item.checkout.time || '—'}）` : '无' }}</td>
            <td class="row-actions">
              <button
                class="link"
                type="button"
                :data-testid="`todo-accept-${item.archiveId}`"
                :disabled="!item.canAccept"
                @click="runTodoAction(item.archiveId, '受理归档')"
              >受理归档</button>
              <button
                class="link"
                type="button"
                :data-testid="`todo-return-${item.archiveId}`"
                @click="runTodoAction(item.archiveId, '退回补签')"
              >退回补签</button>
              <button
                class="link"
                type="button"
                :data-testid="`todo-resend-${item.archiveId}`"
                @click="runTodoAction(item.archiveId, '回送签出')"
              >回送签出</button>
            </td>
          </tr>
          <tr v-if="!archiveTodos.length">
            <td colspan="7" class="empty-state">暂无归档待办</td>
          </tr>
        </tbody>
      </table>
    </section>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">
            <RouterLink
              v-if="detailField === column && (isReport || isArchive)"
              class="link"
              :to="`/${meta.key}/${row.id}`"
              :data-testid="`code-${row.id}`"
            >{{ row[column] ?? '—' }}</RouterLink>
            <template v-else>{{ row[column] ?? '—' }}</template>
          </td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <RouterLink
              v-if="isReport || isArchive"
              class="link"
              :to="`/${meta.key}/${row.id}`"
              :data-testid="`detail-${row.id}`"
            >查看详情</RouterLink>
            <button
              v-for="action in actionsFor(row)"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              :disabled="action === '受理归档' && !acceptEnabled(row)"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listArchiveTodos,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { ArchiveTodoItem } from '@/domain/receipt'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const isReport = computed(() => meta.key === 'report')
const isArchive = computed(() => meta.key === 'archive')
// 业务编号列可直接点开详情：报告用登记编号（R-x），归档用档案编号（A-x）。
const detailField = computed(() => (isReport.value ? '登记编号' : isArchive.value ? '档案编号' : ''))
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const archiveTodos = ref<ArchiveTodoItem[]>([])
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function actionsFor(row: EntryRow): string[] {
  if (!isArchive.value) return meta.actions
  // 已签收只保留原登记可查的动作，避免已签收回执被误回送成待确认。
  if (row.status === '已确认') return ['登记归档', '提交确认', '撤回记录']
  // 其余阶段都允许发起办理，服务端会按实际已持久化的报告与签出复核。
  return ['受理归档', '退回补签', '回送签出', '提交确认', '撤回记录']
}

function acceptEnabled(row: EntryRow): boolean {
  if (row.status === '已确认') return true
  // 详情与待办都以持久化报告状态为准；行内按钮只做轻量禁用提示，服务端仍会复核。
  const todo = archiveTodos.value.find((item) => item.archiveId === Number(row.id))
  return todo ? todo.canAccept : true
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    // 无论成功与否，都采用浏览器里实际持久化后的记录，避免把拒写的动作显示成已确认。
    if (isReport.value || isArchive.value) await reloadArchiveTodos()
    await reload()
    if (!result.ok) throw new Error(result.message)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function runTodoAction(id: number, action: string) {
  errorMessage.value = ''
  try {
    const result = await applyAction('archive', id, action)
    await reloadArchiveTodos()
    await reload()
    if (!result.ok) throw new Error(result.message)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function reloadArchiveTodos() {
  if (!isArchive.value) {
    archiveTodos.value = []
    return
  }
  try {
    archiveTodos.value = listArchiveTodos()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '归档待办读取失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(async () => {
  await Promise.all([reload(), reloadArchiveTodos()])
})
</script>
