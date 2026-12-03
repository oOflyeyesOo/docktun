<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AlertCircle, Check, ClipboardList, Copy, Download, FileJson, Loader2, RefreshCw } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { useClipboardFeedback } from '../composables/useClipboardFeedback'

const { apiFetch, apiResponse } = useApi()
const operations = ref<any[]>([])
const deliveries = ref<any[]>([])
const preview = ref<any>(null)
const loading = ref(false)
const generatingBundle = ref(false)
const error = ref('')
const copiedKey = ref<string | null>(null)
const clipboard = useClipboardFeedback<string>(
  (key) => { copiedKey.value = key },
  (msg) => { error.value = msg },
)

function phaseBadgeClass(phase: string) {
  if (phase === 'complete' || phase === 'delivered') return 'bg-emerald-100 text-emerald-800'
  if (phase === 'failed') return 'bg-rose-100 text-rose-800'
  if (phase === 'interrupted') return 'bg-amber-100 text-amber-800'
  return 'bg-indigo-100 text-indigo-800'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [jobs, alerts] = await Promise.all([
      apiFetch<any[]>('/api/operations'),
      apiFetch<any[]>('/api/notifications/deliveries'),
    ])
    operations.value = Array.isArray(jobs) ? jobs : []
    deliveries.value = Array.isArray(alerts) ? alerts : []
  } catch (e: any) {
    error.value = e.message || 'Unable to read operational state'
  } finally {
    loading.value = false
  }
}

async function support() {
  error.value = ''
  generatingBundle.value = true
  try {
    preview.value = await apiFetch('/api/support-bundles', {
      method: 'POST',
      body: JSON.stringify({ include_operations: true }),
    })
  } catch (e: any) {
    error.value = e.message || 'Unable to generate support bundle preview'
  } finally {
    generatingBundle.value = false
  }
}

async function download() {
  if (!preview.value) return
  try {
    const response = await apiResponse('/api/support-bundles/' + preview.value.id)
    const url = URL.createObjectURL(await response.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = 'docktun-support.json'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  } catch (e: any) {
    error.value = e.message || 'Unable to download support bundle'
  }
}

async function retry(id: string) {
  try {
    await apiFetch('/api/notifications/deliveries/' + id + '/retry', { method: 'POST' })
    await load()
  } catch (e: any) {
    error.value = e.message || 'Retry failed'
  }
}

async function acknowledge(id: string) {
  if (!confirm('Confirm that you inspected the current container and recovered any interrupted replacement. This releases the operation lock; it does not rerun the operation.')) {
    return
  }
  try {
    await apiFetch('/api/operations/' + id + '/acknowledge', { method: 'POST' })
    await load()
  } catch (e: any) {
    error.value = e.message || 'Acknowledge failed'
  }
}

onMounted(load)
</script>

<template>
  <section class="cyber-card space-y-5" aria-label="Operations and support">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <ClipboardList class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-slate-900">Operations &amp; Recovery History</h2>
          <p class="text-xs text-slate-600">Durable maintenance state, alert delivery outcomes, and support bundle export.</p>
        </div>
      </div>
      <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="loading" @click="load">
        <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
        <span>Refresh</span>
      </button>
    </div>

    <div v-if="loading && !operations.length" role="status" class="py-4 text-center text-xs text-slate-600">
      <Loader2 class="mx-auto mb-1.5 h-4 w-4 animate-spin text-indigo-600" />
      Reading current operational state…
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
      <AlertCircle class="h-4 w-4 shrink-0 text-rose-600" />
      <span>{{ error }}</span>
    </div>

    <div class="space-y-2 max-h-80 overflow-auto pr-1">
      <article
        v-for="job in operations"
        :key="job.id"
        class="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-1.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <strong class="text-slate-900 font-semibold">{{ job.kind }} · {{ job.target }}</strong>
          <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" :class="phaseBadgeClass(job.phase)">
            {{ job.phase }}
          </span>
        </div>
        <p v-if="job.message" class="text-slate-700 leading-relaxed">{{ job.message }}</p>
        <p v-for="resource in job.resources || []" :key="resource" class="font-mono text-[11px] text-slate-600 break-all">
          Recovery resource: {{ resource }}
        </p>
        <p class="text-[11px] text-slate-500">
          {{ new Date(job.updated_at * 1000).toLocaleString() }} · <span class="font-mono">{{ job.id }}</span>
        </p>
        <button
          v-if="job.phase === 'interrupted'"
          type="button"
          class="cyber-btn-secondary mt-1 text-xs"
          @click="acknowledge(job.id)"
        >
          Acknowledge inspected recovery
        </button>
      </article>
      <p v-if="!operations.length && !loading" class="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
        No recorded maintenance operations yet.
      </p>
    </div>

    <details class="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
      <summary class="cursor-pointer text-xs font-semibold text-slate-800 select-none">
        Alert delivery history ({{ deliveries.length }})
      </summary>
      <div class="mt-3 space-y-2">
        <div v-for="delivery in deliveries" :key="delivery.id" class="border-t border-slate-200 pt-2.5 text-xs space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium text-slate-800">{{ delivery.kind }}</span>
            <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" :class="phaseBadgeClass(delivery.phase)">
              {{ delivery.phase }} · {{ delivery.attempts }} failed attempts
            </span>
          </div>
          <p v-if="delivery.message" class="text-slate-700">{{ delivery.message }}</p>
          <p v-if="delivery.last_error" class="text-amber-700 font-mono text-[11px] break-all">{{ delivery.last_error }}</p>
          <button
            v-if="delivery.phase === 'failed'"
            type="button"
            class="cyber-btn-secondary mt-1 text-xs"
            @click="retry(delivery.id)"
          >
            Retry exhausted delivery
          </button>
        </div>
        <p v-if="!deliveries.length" class="text-xs text-slate-500 pt-1">No alert deliveries recorded.</p>
      </div>
    </details>

    <div class="border-t border-slate-200 pt-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-sm font-semibold text-slate-900">Support Bundle</h3>
          <p class="text-xs text-slate-600 mt-0.5">
            Preview a metadata-only export. Environment values, credentials, app data, raw logs, and host mount source paths are excluded.
          </p>
        </div>
        <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="generatingBundle" @click="support">
          <Loader2 v-if="generatingBundle" class="h-3.5 w-3.5 animate-spin" />
          <FileJson v-else class="h-3.5 w-3.5" />
          <span>{{ generatingBundle ? 'Generating…' : 'Generate preview' }}</span>
        </button>
      </div>

      <div v-if="preview" class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
        <pre class="max-h-72 overflow-auto text-[11px] leading-relaxed whitespace-pre-wrap bg-slate-950 text-slate-100 p-3 rounded-lg">{{ JSON.stringify(preview.report, null, 2) }}</pre>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <span class="font-medium text-slate-600 shrink-0">SHA-256:</span>
            <code class="font-mono text-[11px] text-slate-800 break-all">{{ preview.sha256 }}</code>
            <button
              type="button"
              @click="clipboard.copy('bundle-sha', preview.sha256)"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50 transition shrink-0"
            >
              <Check v-if="copiedKey === 'bundle-sha'" class="h-3 w-3 text-emerald-600" />
              <Copy v-else class="h-3 w-3" />
              <span>{{ copiedKey === 'bundle-sha' ? 'Copied' : 'Copy' }}</span>
            </button>
          </div>
          <button type="button" class="cyber-btn gap-1.5" @click="download">
            <Download class="h-3.5 w-3.5" />
            <span>Download this preview</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
