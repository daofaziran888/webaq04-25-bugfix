<template>
  <section class="page detail-page" :data-module="'report'" data-testid="report-detail">
    <header class="page-head detail-head">
      <div>
        <p class="detail-eyebrow">巡线报告详情</p>
        <h2>{{ code }}</h2>
        <p class="page-desc">报告状态以浏览器实际持久化的内容为准；提交按钮固定在页首，长清单无需滚到行尾。</p>
      </div>
      <div class="detail-actions">
        <RouterLink class="btn ghost" to="/report" data-testid="back-report">返回报告列表</RouterLink>
      </div>
    </header>

    <section v-if="errorMessage" class="detail-alert" data-testid="report-error">{{ errorMessage }}</section>

    <div class="detail-actions sticky-actions">
      <button
        class="btn primary"
        type="button"
        data-testid="report-submit"
        :disabled="submitting"
        @click="submitReport"
      >
        {{ submitting ? '提交中…' : submitLabel }}
      </button>
      <button
        class="btn"
        type="button"
        data-testid="report-export"
        @click="exportReport"
      >导出本报告清单</button>
    </div>

    <section class="detail-grid">
      <article class="detail-card">
        <h3>登记内容</h3>
        <dl class="detail-list">
          <template v-for="field in fields" :key="field">
            <dt>{{ field }}</dt>
            <dd :data-testid="`report-field-${field}`">{{ row?.[field] ?? '—' }}</dd>
          </template>
          <dt>当前状态</dt>
          <dd data-testid="report-status">{{ row?.status ?? '—' }}</dd>
          <dt>登记编号</dt>
          <dd data-testid="report-registered-code">{{ row?.['登记编号'] || code }}</dd>
          <dt>签出编号</dt>
          <dd data-testid="report-checkout">{{ checkout?.token ?? '无' }}</dd>
          <dt>签出时间</dt>
          <dd data-testid="report-checkout-time">{{ checkout?.time || '—' }}</dd>
          <dt>签出版本</dt>
          <dd data-testid="report-checkout-version">{{ checkout?.version ?? '—' }}</dd>
        </dl>
      </article>

      <article class="detail-card">
        <h3>关联资料归档</h3>
        <table class="data-table" data-testid="report-archives">
          <thead><tr><th>档案编号</th><th>资料名</th><th>受理阶段</th><th>回执</th></tr></thead>
          <tbody>
            <tr v-for="item in archives" :key="item.id" :data-testid="`report-archive-${item.id}`">
              <td><RouterLink :to="`/archive/${item.id}`">{{ item['档案编号'] }}</RouterLink></td>
              <td>{{ item['资料名'] || item['附注'] || '—' }}</td>
              <td>{{ item['受理阶段'] || item.status }}</td>
              <td>{{ item['回执编号'] || '—' }}</td>
            </tr>
            <tr v-if="!archives.length">
              <td colspan="4" class="empty-state">暂无关联的归档登记</td>
            </tr>
          </tbody>
        </table>
      </article>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import {
  downloadEntryById,
  getReportDetail,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { checkoutOf } from '@/domain/receipt'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ id?: string }>()
const route = useRoute()
const meta = moduleMeta('report')
const fields = meta.fields
const row = ref<EntryRow | undefined>()
const code = ref('')
const archives = ref<EntryRow[]>([])
const submitting = ref(false)
const errorMessage = ref('')

const checkout = computed(() => checkoutOf(row.value))
const submitLabel = computed(() => {
  if (row.value?.status === '已确认') return '重新提交（沿用原签出）'
  if (row.value?.status === '已撤回') return '重新提交报告'
  if (row.value?.status === '草稿') return '提交报告'
  return '提交确认报告'
})

function currentRef(): string | undefined {
  const raw = (props.id ?? route.params.id) as string | undefined
  if (raw === undefined || String(raw).trim() === '') return undefined
  return String(raw).trim()
}

function load() {
  const ref = currentRef()
  if (!ref) {
    errorMessage.value = '缺少报告编号'
    return
  }
  const detail = getReportDetail(ref)
  if (!detail) {
    errorMessage.value = `没有找到「${ref}」对应的巡线报告`
    row.value = undefined
    archives.value = []
    return
  }
  row.value = detail.row
  code.value = detail.code
  archives.value = detail.related
}

async function submitReport() {
  const ref = currentRef()
  if (!ref) return
  submitting.value = true
  errorMessage.value = ''
  try {
    const result = await applyAction('report', ref, '提交报告')
    // 拒写时也重新读取详情：显示的是浏览器里实际持久化的草稿，可直接重试。
    load()
    if (!result.ok) throw new Error(result.message)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '提交失败'
  } finally {
    submitting.value = false
  }
}

async function exportReport() {
  errorMessage.value = ''
  try {
    const ref = currentRef()
    if (!ref) throw new Error('缺少报告编号')
    downloadEntryById('report', ref)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function syncFromStorage() {
  if (document.visibilityState === 'visible') load()
}

// 详情页停留时也随持久层刷新：报告员在别处提交后，详情不会停留在旧草稿。
let pollTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  load()
  window.addEventListener('focus', syncFromStorage)
  document.addEventListener('visibilitychange', syncFromStorage)
  window.addEventListener('storage', syncFromStorage)
  pollTimer = setInterval(syncFromStorage, 2000)
})
onUnmounted(() => {
  window.removeEventListener('focus', syncFromStorage)
  document.removeEventListener('visibilitychange', syncFromStorage)
  window.removeEventListener('storage', syncFromStorage)
  if (pollTimer) clearInterval(pollTimer)
})
watch(() => route.params.id, load)
watch(() => route.fullPath, load)
</script>
