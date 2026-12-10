import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import CrossModulePanel from '@/views/CrossModulePanel.vue'
import ReportDetailView from '@/views/ReportDetailView.vue'
import ArchiveDetailView from '@/views/ArchiveDetailView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/cross-module', name: 'cross-module', component: CrossModulePanel },
    { path: '/report/:id', name: 'report-detail', component: ReportDetailView, props: true },
    { path: '/archive/:id', name: 'archive-detail', component: ArchiveDetailView, props: true },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router