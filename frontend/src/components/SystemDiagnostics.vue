<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Activity, AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

const { apiFetch } = useApi()
const report = ref<{ checked_at: string; checks: Array<{ name: string; ok: boolean; message: string }> } | null>(null)
const loading = ref(false)
const error = ref('')

async function refresh() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    report.value = await apiFetch('/api/diagnostics')
  } catch (e: any) {
    error.value = e.message || 'Unable to load diagnostics'
    report.value = null
  } finally {
    loading.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <section class="cyber-card space-y-4" aria-label="System diagnostics" aria-live="polite" :aria-busy="loading">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <Activity class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-slate-900">System Diagnostics</h2>
          <p class="text-xs text-slate-600">Checks run from DockTun. A ready dashboard can still have an unavailable Docker engine.</p>
        </div>
      </div>
      <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="loading" @click="refresh">
        <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
        <span>{{ loading ? 'Checking…' : 'Check again' }}</span>
      </button>
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
      <AlertCircle class="h-4 w-4 shrink-0 text-rose-600" />
      <span>{{ error }}</span>
    </div>

    <div v-if="loading && !report" class="py-6 text-center text-xs text-slate-600">
      <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
      Running system checks…
    </div>

    <div v-else-if="report?.checks?.length" class="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/40">
      <div v-for="check in report.checks" :key="check.name" class="p-3.5 space-y-1">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-sm font-medium text-slate-900">{{ check.name }}</span>
          <span
            class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            :class="check.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
          >
            <CheckCircle2 v-if="check.ok" class="h-3 w-3" />
            <AlertCircle v-else class="h-3 w-3" />
            {{ check.ok ? 'Available' : 'Needs attention' }}
          </span>
        </div>
        <p class="text-xs text-slate-600 leading-relaxed">{{ check.message }}</p>
      </div>
    </div>

    <p v-if="report" class="text-[11px] text-slate-500">
      Last checked {{ new Date(report.checked_at).toLocaleString() }}. Refresh to check the current state.
    </p>
  </section>
</template>
