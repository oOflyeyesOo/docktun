<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUpCircle, X, CheckCircle2, AlertCircle, Sparkles, ExternalLink, RotateCcw, Copy, Check } from 'lucide-vue-next'
import { useClipboardFeedback } from '../../../composables/useClipboardFeedback'

export interface UpdateContainerItem {
  id: string
  name: string
  image: string
  project_name?: string
  connected_to_cloudflared?: boolean
  [key: string]: any
}

export interface UpdateResultData {
  name: string
  output: string
  success: boolean
  error?: string
}

export interface UpdatePlanCheck {
  id: string
  label: string
  status: string
  message: string
}

export interface UpdatePlanData {
  ready?: boolean
  rollback_scope?: string
  checks?: UpdatePlanCheck[]
}

const props = defineProps<{
  confirmContainer?: UpdateContainerItem | null
  result?: UpdateResultData | null
  updatePlan?: UpdatePlanData | null
  updatePlanLoading?: boolean
  updatePlanError?: string | null
}>()

const emit = defineEmits<{
  (e: 'close-confirm'): void
  (e: 'close-result'): void
  (e: 'confirm', container: UpdateContainerItem): void
}>()

const router = useRouter()

const copiedOutput = ref(false)
const resultClipboard = useClipboardFeedback<boolean>(key => { copiedOutput.value = key === true })
watch(() => props.result, () => resultClipboard.reset())
function copyResultOutput() {
  if (!props.result?.output) return
  return resultClipboard.copy(true, props.result.output)
}

function checkBadgeClass(status = '') {
  const s = status.toLowerCase()
  if (s === 'pass' || s === 'ok' || s === 'ready' || s === 'success') return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  if (s === 'warn' || s === 'warning') return 'bg-amber-50 text-amber-700 border-amber-200'
  if (s === 'fail' || s === 'failed' || s === 'error' || s === 'blocked') return 'bg-rose-50 text-rose-700 border-rose-200'
  return 'bg-slate-100 text-slate-700 border-slate-200'
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (props.result) emit('close-result')
  else if (props.confirmContainer) emit('close-confirm')
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))

const isDockTunSelf = computed(() => {
  if (!props.confirmContainer) return false
  const name = (props.confirmContainer.name || '').toLowerCase().replace(/^\//, '')
  const image = (props.confirmContainer.image || '').toLowerCase()
  return (
    name === 'docktun' ||
    (name.includes('docktun') && !name.includes('cloudflared')) ||
    (image.includes('docktun') && !image.includes('cloudflared'))
  )
})

function goToUpdater() {
  emit('close-confirm')
  router.push('/settings')
}

let confirmBackdropMouseDown = false
let resultBackdropMouseDown = false

function onConfirmBackdropMouseDown(e: MouseEvent) {
  confirmBackdropMouseDown = e.target === e.currentTarget
}

function onConfirmBackdropClick(e: MouseEvent) {
  const selection = window.getSelection()?.toString()
  if (selection && selection.length > 0) {
    confirmBackdropMouseDown = false
    return
  }
  if (confirmBackdropMouseDown && e.target === e.currentTarget) {
    emit('close-confirm')
  }
  confirmBackdropMouseDown = false
}

function onResultBackdropMouseDown(e: MouseEvent) {
  resultBackdropMouseDown = e.target === e.currentTarget
}

function onResultBackdropClick(e: MouseEvent) {
  const selection = window.getSelection()?.toString()
  if (selection && selection.length > 0) {
    resultBackdropMouseDown = false
    return
  }
  if (resultBackdropMouseDown && e.target === e.currentTarget) {
    emit('close-result')
  }
  resultBackdropMouseDown = false
}
</script>

<template>
  <!-- UPDATE CONFIRMATION MODAL -->
  <div
    v-if="confirmContainer"
    class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
    @mousedown="onConfirmBackdropMouseDown"
    @click="onConfirmBackdropClick"
  >
    <div
      class="w-full max-w-lg rounded-xl border border-amber-300 bg-white p-6 shadow-xl space-y-5"
      role="dialog"
      aria-modal="true"
      aria-label="Update container confirmation"
      @mousedown.stop
      @mouseup.stop
      @click.stop
    >
      <div class="flex items-start justify-between">
        <div class="flex items-center gap-3">
          <div class="rounded-lg bg-amber-500/20 p-2.5 text-amber-600 border border-amber-500/30">
            <ArrowUpCircle class="h-6 w-6" />
          </div>
          <div>
            <h3 class="text-lg font-bold text-slate-900">Update Container</h3>
            <p class="text-xs text-slate-600 font-mono">{{ confirmContainer.name }}</p>
          </div>
        </div>
        <button @click="emit('close-confirm')" class="text-slate-600 hover:text-slate-800">
          <X class="h-5 w-5" />
        </button>
      </div>

      <div v-if="updatePlanLoading || updatePlanError || (updatePlan?.checks && updatePlan.checks.length > 0)" class="space-y-2 text-xs rounded-lg border border-slate-200 bg-slate-50/80 p-3.5" aria-live="polite">
        <p v-if="updatePlanLoading" class="flex items-center gap-2 text-slate-600">
          <RotateCcw class="h-3.5 w-3.5 animate-spin text-amber-600 shrink-0" />
          <span>Staging candidate image and checking migration safety. Your running container is unchanged.</span>
        </p>
        <p v-if="updatePlanError" role="alert" class="text-rose-700 font-medium">{{ updatePlanError }}</p>
        <div v-for="check in updatePlan?.checks || []" :key="check.id" class="border-b border-slate-200/70 last:border-b-0 pb-2 last:pb-0">
          <div class="flex items-center justify-between gap-2">
            <strong class="text-slate-800">{{ check.label }}</strong>
            <span class="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide" :class="checkBadgeClass(check.status)">
              {{ check.status }}
            </span>
          </div>
          <p class="mt-1 text-slate-600">{{ check.message }}</p>
        </div>
        <p v-if="updatePlan?.rollback_scope" class="text-amber-800 font-medium pt-1">{{ updatePlan.rollback_scope }}</p>
      </div>

      <div class="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs font-mono">
        <div class="flex justify-between">
          <span class="text-slate-500 font-sans">Target Image:</span>
          <span class="text-cyan-700 font-bold">{{ confirmContainer.image }}</span>
        </div>
        <div v-if="confirmContainer.project_name" class="flex justify-between">
          <span class="text-slate-500 font-sans">Stack / Compose:</span>
          <span class="text-emerald-600">{{ confirmContainer.project_name }}</span>
        </div>
        <div class="flex justify-between">
          <span class="text-slate-500 font-sans">Cloudflared Network:</span>
          <span :class="confirmContainer.connected_to_cloudflared ? 'text-emerald-600 font-bold' : 'text-slate-600'">
            {{ confirmContainer.connected_to_cloudflared ? 'Yes (Will maintain connection)' : 'No' }}
          </span>
        </div>
      </div>

      <div v-if="isDockTunSelf" class="rounded-xl border border-cyan-500/40 bg-cyan-50/70 p-4 space-y-2">
        <div class="flex items-start gap-3">
          <div class="rounded-lg bg-cyan-500/20 p-2 text-cyan-700 border border-cyan-500/30">
            <Sparkles class="h-5 w-5" />
          </div>
          <div class="space-y-1">
            <h4 class="text-xs font-bold text-slate-900">DockTun System Dashboard Updater</h4>
            <p class="text-xs text-slate-600 leading-relaxed">
              DockTun manages its own container updates, verified image digests, and health reconnection via the dedicated In-App Updater in Settings.
            </p>
          </div>
        </div>
      </div>

      <p v-else class="text-xs text-slate-700 leading-relaxed">
        DockTun will pull the latest image layers from the remote registry, cleanly recreate the container with your existing volume mounts, environment variables, published ports, and network routes, then verify health.
      </p>

      <div class="flex items-center justify-end gap-3 pt-2">
        <button
          @click="emit('close-confirm')"
          class="cyber-btn-secondary text-xs"
        >
          Cancel
        </button>
        <button
          v-if="isDockTunSelf"
          @click="goToUpdater"
          class="cyber-btn flex items-center gap-2 text-xs text-white border-cyan-600 bg-cyan-600 hover:bg-cyan-500 font-bold shadow-md shadow-cyan-900/20"
        >
          <Sparkles class="h-4 w-4" />
          <span>Open DockTun Updater</span>
          <ExternalLink class="h-3.5 w-3.5 opacity-80" />
        </button>
        <button
          v-else
          @click="emit('confirm', confirmContainer)"
          :disabled="Boolean(updatePlanLoading || (updatePlan && !updatePlan.ready) || updatePlanError)"
          class="cyber-btn flex items-center gap-2 text-xs text-white border-amber-600 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 font-bold shadow-md shadow-amber-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <ArrowUpCircle class="h-4 w-4" />
          <span>Pull & Recreate Container</span>
        </button>
      </div>
    </div>
  </div>

  <!-- UPDATE RESULT MODAL -->
  <div
    v-if="result"
    class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
    @mousedown="onResultBackdropMouseDown"
    @click="onResultBackdropClick"
  >
    <div
      class="w-full max-w-2xl rounded-xl border bg-white p-6 shadow-xl space-y-4"
      :class="result.success ? 'border-emerald-300' : 'border-rose-300'"
      role="dialog"
      aria-modal="true"
      aria-label="Update result"
      @mousedown.stop
      @mouseup.stop
      @click.stop
    >
      <div class="flex items-start justify-between">
        <div class="flex items-center gap-3">
          <div
            class="rounded-lg p-2.5 border"
            :class="result.success ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : 'bg-rose-50 text-rose-600 border-rose-200'"
          >
            <CheckCircle2 v-if="result.success" class="h-6 w-6" />
            <AlertCircle v-else class="h-6 w-6" />
          </div>
          <div>
            <h3 class="text-lg font-bold text-slate-900">
              {{ result.success ? 'Container Updated Successfully' : 'Update Failed' }}
            </h3>
            <p class="text-xs text-slate-600 font-mono">{{ result.name }}</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            @click="copyResultOutput"
            :disabled="!result.output"
            class="cyber-btn-secondary text-xs flex items-center gap-1"
            title="Copy update output"
          >
            <Check v-if="copiedOutput" class="h-3.5 w-3.5 text-emerald-600" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ copiedOutput ? 'Copied' : 'Copy Output' }}</span>
          </button>
          <button @click="emit('close-result')" class="text-slate-600 hover:text-slate-800 p-1">
            <X class="h-5 w-5" />
          </button>
        </div>
      </div>

      <div class="max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-700 shadow-inner">
        <pre class="whitespace-pre-wrap break-all">{{ result.output }}</pre>
      </div>

      <div class="flex items-center justify-end">
        <button
          @click="emit('close-result')"
          class="cyber-btn text-xs"
        >
          Close
        </button>
      </div>
    </div>
  </div>
</template>
