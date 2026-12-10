<template>
  <section class="page detail-page" :data-module="'archive'" data-testid="archive-detail">
    <header class="page-head detail-head">
      <div>
        <p class="detail-eyebrow">资料归档详情</p>
        <h2>{{ detail?.code ?? code }}</h2>
        <p class="page-desc">
          预收登记回执：报告号 {{ reportCode || '—' }}。受理只认可报告实际已持久化的签出，草稿不能作为归档依据。
        </p>
      </div>
      <div class="detail-actions">
        <RouterLink class="btn ghost" to="/archive" data-testid="back-archive">返回归档列表</RouterLink>
        <RouterLink v-if="report" class="btn ghost" :to="`/report/${report.id}`" data-testid="open-linked-report">查看关联报告</RouterLink>
      </div>
    </header>

    <section v-if="errorMessage" class="detail-alert" data-testid="archive-error">{{ errorMessage }}</section>
    <section v-if="noticeMessage" class="detail-notice" data-testid="archive-notice">{{ noticeMessage }}</section>

    <div class="detail-actions sticky-actions">
      <button
        class="btn primary"
        type="button"
        data-testid="archive-accept"
        :disabled="!canAccept || busy"
        @click="run('受理归档')"
      >受理归档</button>
      <button class="btn" type="button" data-testid="archive-return" :disabled="busy" @click="run('退回补签')">退回补签</button>
      <button class="btn" type="button" data-testid="archive-resend" :disabled="busy" @click="run('回送签出')">回送签出</button>
    </div>

    <section class="detail-grid">
      <article class="detail-card">
        <h3>预收登记</h3>
        <dl class="detail-list">
          <dt>档案编号</dt><dd data-testid="archive-code">{{ detail?.code ?? '—' }}</dd>
          <dt>资料名</dt><dd data-testid="archive-material">{{ row?.['资料名'] || row?.['附注'] || '—' }}</dd>
          <dt>报告号</dt><dd data-testid="archive-report-code">{{ reportCode || '—' }}</dd>
          <dt>当前状态</dt><dd data-testid="archive-status">{{ row?.status ?? '—' }}</dd>
          <dt>受理阶段</dt><dd data-testid="archive-stage">{{ stage }}</dd>
          <dt>登记回执</dt><dd data-testid="archive-receipt">{{ receipt?.receiptNo || '—' }}</dd>
        </dl>
      </article>

      <article class="detail-card">
        <h3>报告实际签出</h3>
        <dl class="detail-list">
          <dt>报告状态</dt><dd data-testid="linked-report-status">{{ report?.status ?? '无对应报告' }}</dd>
          <dt>报告号</dt><dd data-testid="linked-report-code">{{ reportCode || '—' }}</dd>
          <dt>签出编号</dt><dd data-testid="linked-checkout">{{ checkout?.token || '无' }}</dd>
          <dt>签出时间</dt><dd data-testid="linked-checkout-time">{{ checkout?.time || '—' }}</dd>
          <dt>签出版本</dt><dd data-testid="linked-checkout-version">{{ checkout?.version ?? '—' }}</dd>
        </dl>
      </article>

      <article class="detail-card">
        <h3>已签收回执</h3>
        <p class="page-desc">既有已签收记录或同步到实际签出并继续受理后的回执，都按原登记可查。</p>
        <dl class="detail-list">
          <dt>回执编号</dt><dd data-testid="receipt-no">{{ receipt?.receiptNo || '—' }}</dd>
          <dt>预收登记回执</dt><dd data-testid="receipt-prereg">{{ row?.['预收登记回执编号'] || row?.['回执编号'] || '—' }}</dd>
          <dt>回执时间</dt><dd data-testid="receipt-time">{{ receipt?.receiptTime || '—' }}</dd>
          <dt>签收签出编号</dt><dd data-testid="receipt-checkout">{{ receipt?.checkoutToken || '—' }}</dd>
          <dt>签收签出时间</dt><dd data-testid="receipt-checkout-time">{{ receipt?.checkoutTime || '—' }}</dd>
          <dt>回执报告号</dt><dd data-testid="receipt-report-code">{{ row?.['回执报告号'] || reportCode || '—' }}</dd>
        </dl>
      </article>

      <article class="detail-card">
        <h3>办理轨迹</h3>
        <p class="page-desc">同一条 A-31 上的预收、退回与回送都记在原登记，重开仍能读到谁办到了哪一步。</p>
        <dl class="detail-list">
          <dt>预收回执</dt><dd data-testid="track-receipt">{{ row?.['回执编号'] || '—' }}</dd>
          <dt>退回时间</dt><dd data-testid="track-return-time">{{ row?.['退回时间'] || '—' }}</dd>
          <dt>退回报告号</dt><dd data-testid="track-return-report">{{ row?.['退回报告号'] || '—' }}</dd>
          <dt>回送签出</dt><dd data-testid="track-resend-checkout">{{ row?.['回送签出编号'] || '—' }}</dd>
          <dt>回送时间</dt><dd data-testid="track-resend-time">{{ row?.['回送时间'] || '—' }}</dd>
          <dt>签收人</dt><dd data-testid="track-signer">{{ row?.['签收人'] || '—' }}</dd>
        </dl>
      </article>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { getArchiveDetail, runAction as applyAction } from '@/api/local-service'
import { canAcceptArchive } from '@/domain/receipt'
import type { ArchiveStage, CheckoutInfo } from '@/domain/receipt'
import type { EntryRow } from '@/data/types'

type ArchiveDetail = {
  row: EntryRow
  code: string
  reportCode: string
  report?: EntryRow
  receipt: {
    signed: boolean
    receiptNo: string
    receiptTime: string
    checkoutToken: string
    checkoutTime: string
    legacy: boolean
  }
  receiptCheckout?: CheckoutInfo
  stage: ArchiveStage
}

const props = defineProps<{ id?: string }>()
const route = useRoute()
const detail = ref<ArchiveDetail | undefined>()
const code = ref('')
const row = computed(() => detail.value?.row)
const report = computed(() => detail.value?.report)
const reportCode = computed(() => detail.value?.reportCode ?? '')
const receipt = computed(() => detail.value?.receipt)
const checkout = computed(() => detail.value?.receiptCheckout)
const stage = ref<ArchiveStage>('待预收')
const busy = ref(false)
const errorMessage = ref('')
const noticeMessage = ref('')

const canAccept = computed(() => {
  if (!detail.value) return false
  return canAcceptArchive(row.value!, report.value)
})

function currentRef(): string | undefined {
  const raw = (props.id ?? route.params.id) as string | undefined
  if (raw === undefined || String(raw).trim() === '') return undefined
  return String(raw).trim()
}

function load() {
  const ref = currentRef()
  if (!ref) {
    errorMessage.value = '缺少档案编号'
    return
  }
  const payload = getArchiveDetail(ref)
  if (!payload) {
    errorMessage.value = `没有找到「${ref}」对应的资料归档`
    detail.value = undefined
    return
  }
  detail.value = payload
  code.value = payload.code
  // 阶段直接从实际持久化的报告状态推导，打开页面期间报告员补签后刷新即可同步。
  stage.value = deriveStage()
}

function deriveStage(): ArchiveStage {
  return detail.value?.stage ?? '待预收'
}

async function run(action: string) {
  const ref = currentRef()
  if (!ref) return
  busy.value = true
  errorMessage.value = ''
  noticeMessage.value = ''
  try {
    const result = await applyAction('archive', ref, action)
    // 从已打开的 A-31 继续办理：完成后重新读取持久化结果，而不是沿用旧详情。
    load()
    if (!result.ok) throw new Error(result.message)
    noticeMessage.value = result.message
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '办理失败'
  } finally {
    busy.value = false
  }
}

function syncFromStorage() {
  if (document.visibilityState === 'visible') load()
}

let pollTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  load()
  window.addEventListener('focus', syncFromStorage)
  document.addEventListener('visibilitychange', syncFromStorage)
  window.addEventListener('storage', syncFromStorage)
  // 已打开详情但报告员在别处补签时，阶段与签出在短时间内同步为实际持久结果。
  pollTimer = setInterval(syncFromStorage, 2000)
})
onUnmounted(() => {
  window.removeEventListener('focus', syncFromStorage)
  document.removeEventListener('visibilitychange', syncFromStorage)
  window.removeEventListener('storage', syncFromStorage)
  if (pollTimer) clearInterval(pollTimer)
})
watch(() => route.params.id, load)
</script>
