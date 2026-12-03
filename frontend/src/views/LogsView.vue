<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  RotateCcw,
  Copy,
  Check,
  ScrollText,
  Download,
  Shield,
  Search,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
  Pause,
  Play,
  Trash2,
  AlertTriangle,
  ArrowDownToLine,
  WrapText,
  WifiOff,
  RefreshCw,
} from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useApi } from '../composables/useApi'
import { useClipboardFeedback } from '../composables/useClipboardFeedback'
import { createAsyncScope } from '../lib/async-lifecycle.mjs'
import {
  classifyLogSeverity,
  matchesLogLevel,
  countLogSeverities,
  describeStreamStatus,
  getAuditActionTone,
  formatAuditDetail,
  formatTimestampLabel,
} from '../lib/logs-alerts.mjs'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const { apiFetch } = useApi()

// Top Navigation Tab
const activeTab = ref<'stream' | 'audit'>((route.query.tab as string) === 'audit' ? 'audit' : 'stream')

watch(
  () => route.query.tab,
  (newTab) => {
    if (newTab === 'audit' || newTab === 'stream') {
      activeTab.value = newTab
    }
  }
)

function setTab(tab: 'stream' | 'audit') {
  activeTab.value = tab
  router.replace({ query: { ...route.query, tab } })
}

// Shared clipboard error banner (avoids window.alert)
const clipboardError = ref('')
let clipboardErrTimer: ReturnType<typeof setTimeout> | null = null
function handleClipboardError(msg: string) {
  clipboardError.value = msg
  if (clipboardErrTimer) clearTimeout(clipboardErrTimer)
  clipboardErrTimer = setTimeout(() => {
    clipboardError.value = ''
  }, 5000)
}

// ============================================================================
// 1. REALTIME STREAMING LOGS STATE
// ============================================================================
interface LogEntry {
  time: string
  message: string
}

const selectedSource = ref('cloudflared')
const containers = ref<any[]>([])
const containersError = ref('')
const logs = ref<LogEntry[]>([])
const pausedQueue = ref<LogEntry[]>([])
const streamPaused = ref(false)
const containerLogText = ref('')
const containerLogsError = ref('')
const filter = ref<'all' | 'error' | 'warn' | 'info'>('all')
const search = ref('')
const autoScroll = ref(true)
const wrapLines = ref(true)
const logContainer = ref<HTMLElement>()
const wsStatus = ref<'DISCONNECTED' | 'CONNECTING' | 'OPEN' | 'CLOSED' | 'STANDBY'>('DISCONNECTED')
const loadingContainerLogs = ref(false)
const copied = ref(false)

let ws: WebSocket | null = null
let containerPollTimer: ReturnType<typeof setInterval> | null = null
let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null
const containerLogScope = createAsyncScope()

const streamStatus = computed(() =>
  describeStreamStatus({
    source: selectedSource.value,
    wsStatus: wsStatus.value,
    paused: streamPaused.value,
    loading: loadingContainerLogs.value,
    hasError: Boolean(containerLogsError.value),
  })
)

const streamStatusBadgeClass = computed(() => {
  switch (streamStatus.value.tone) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'amber':
      return 'bg-amber-50 text-amber-700 border-amber-200'
    case 'cyan':
      return 'bg-cyan-50 text-cyan-700 border-cyan-200'
    case 'sky':
      return 'bg-sky-50 text-sky-700 border-sky-200'
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200'
    default:
      return 'bg-slate-100 text-slate-600 border-slate-300'
  }
})

const streamDotClass = computed(() => {
  switch (streamStatus.value.tone) {
    case 'emerald':
      return 'bg-emerald-500'
    case 'amber':
      return 'bg-amber-500'
    case 'cyan':
      return 'bg-cyan-500'
    case 'sky':
      return 'bg-sky-500'
    case 'rose':
      return 'bg-rose-500'
    default:
      return 'bg-slate-400'
  }
})

function scrollToBottom() {
  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight
    }
  })
}

function getWsUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${location.host}/api/logs/ws?token=${encodeURIComponent(authStore.token || '')}`
}

function stopWs() {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer)
    wsReconnectTimer = null
  }
  if (ws) {
    ws.onopen = null
    ws.onmessage = null
    ws.onclose = null
    ws.close()
    ws = null
  }
}

function connectWs() {
  stopWs()
  if (!authStore.token) {
    wsStatus.value = 'DISCONNECTED'
    return
  }
  try {
    ws = new WebSocket(getWsUrl())
  } catch {
    wsStatus.value = 'CLOSED'
    return
  }
  wsStatus.value = 'CONNECTING'
  ws.onopen = () => {
    wsStatus.value = 'OPEN'
    // Reset local buffer on fresh open because the hub replays its ring buffer on register.
    logs.value = []
    pausedQueue.value = []
  }
  ws.onclose = () => {
    wsStatus.value = 'CLOSED'
    if (selectedSource.value === 'cloudflared' && activeTab.value === 'stream') {
      wsReconnectTimer = setTimeout(connectWs, 3000)
    }
  }
  ws.onmessage = (e) => {
    try {
      const entry = JSON.parse(e.data) as LogEntry
      if (streamPaused.value) {
        pausedQueue.value.push(entry)
        if (pausedQueue.value.length > 2000) pausedQueue.value.shift()
        return
      }
      logs.value.push(entry)
      if (logs.value.length > 2000) logs.value.shift()
      if (autoScroll.value) scrollToBottom()
    } catch {
      // Ignore malformed frames
    }
  }
}

async function fetchContainers() {
  containersError.value = ''
  try {
    containers.value = (await apiFetch<any[]>('/api/docker/containers')) || []
  } catch (e: any) {
    containersError.value = e?.message || 'Could not load Docker containers for the source selector.'
  }
}

async function fetchContainerLogs() {
  if (selectedSource.value === 'cloudflared') return
  const target = selectedSource.value
  const current = containerLogScope.begin()
  loadingContainerLogs.value = true
  containerLogsError.value = ''
  try {
    const res = await apiFetch<{ logs: string }>(
      `/api/docker/containers/${encodeURIComponent(target)}/logs?tail=300&timestamps=true`
    )
    if (!current() || selectedSource.value !== target) return
    containerLogText.value = res?.logs || ''
    if (autoScroll.value) scrollToBottom()
  } catch (e: any) {
    if (!current() || selectedSource.value !== target) return
    containerLogsError.value = e?.message || 'Failed to load container logs.'
  } finally {
    if (current()) {
      loadingContainerLogs.value = false
    }
  }
}

function startContainerPolling() {
  stopContainerPolling()
  if (!streamPaused.value) {
    containerPollTimer = setInterval(fetchContainerLogs, 3000)
  }
}

function stopContainerPolling() {
  if (containerPollTimer) {
    clearInterval(containerPollTimer)
    containerPollTimer = null
  }
}

function togglePauseStream() {
  streamPaused.value = !streamPaused.value
  if (selectedSource.value === 'cloudflared') {
    if (!streamPaused.value && pausedQueue.value.length) {
      logs.value.push(...pausedQueue.value)
      if (logs.value.length > 2000) {
        logs.value = logs.value.slice(logs.value.length - 2000)
      }
      pausedQueue.value = []
      if (autoScroll.value) scrollToBottom()
    }
  } else {
    if (streamPaused.value) {
      stopContainerPolling()
    } else {
      fetchContainerLogs()
      startContainerPolling()
    }
  }
}

function clearLogsBuffer() {
  if (selectedSource.value === 'cloudflared') {
    logs.value = []
    pausedQueue.value = []
  }
}

function resetLogFilters() {
  filter.value = 'all'
  search.value = ''
}

watch(selectedSource, (newSource) => {
  logsClipboard.reset()
  containerLogScope.invalidate()
  stopContainerPolling()
  streamPaused.value = false
  pausedQueue.value = []
  containerLogsError.value = ''

  if (activeTab.value !== 'stream') return

  if (newSource === 'cloudflared') {
    containerLogText.value = ''
    connectWs()
  } else {
    stopWs()
    wsStatus.value = 'STANDBY'
    containerLogText.value = ''
    fetchContainerLogs()
    startContainerPolling()
  }
})

const rawContainerLines = computed(() => {
  if (!containerLogText.value) return []
  return containerLogText.value.split('\n').filter((line, idx, arr) => !(idx === arr.length - 1 && line === ''))
})

const logLevelCounts = computed(() => {
  const lines =
    selectedSource.value === 'cloudflared'
      ? logs.value.map((l) => l.message || '')
      : rawContainerLines.value
  return countLogSeverities(lines)
})

const totalLogLines = computed(() =>
  selectedSource.value === 'cloudflared' ? logs.value.length : rawContainerLines.value.length
)

const filteredWsLogs = computed(() => {
  let result = logs.value
  if (filter.value !== 'all') {
    result = result.filter((l) => matchesLogLevel(l.message, filter.value))
  }
  if (search.value.trim()) {
    const s = search.value.trim().toLowerCase()
    result = result.filter((l) => (l.message || '').toLowerCase().includes(s) || (l.time || '').toLowerCase().includes(s))
  }
  return result
})

const filteredContainerLogs = computed(() => {
  let lines = rawContainerLines.value
  if (filter.value !== 'all') {
    lines = lines.filter((l) => matchesLogLevel(l, filter.value))
  }
  if (search.value.trim()) {
    const s = search.value.trim().toLowerCase()
    lines = lines.filter((l) => l.toLowerCase().includes(s))
  }
  return lines
})

const visibleLogCount = computed(() =>
  selectedSource.value === 'cloudflared' ? filteredWsLogs.value.length : filteredContainerLogs.value.length
)

function getLogRowClass(msg: string) {
  const sev = classifyLogSeverity(msg)
  if (sev === 'error') return 'bg-rose-50/60 text-rose-700 font-medium'
  if (sev === 'warn') return 'bg-amber-50/50 text-amber-800'
  return 'text-slate-700'
}

function getLevelPillClass(level: 'all' | 'error' | 'warn' | 'info') {
  const active = filter.value === level
  if (!active) return 'bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-slate-200'
  switch (level) {
    case 'error':
      return 'bg-rose-50 text-rose-700 border-rose-300 font-semibold'
    case 'warn':
      return 'bg-amber-50 text-amber-800 border-amber-300 font-semibold'
    case 'info':
      return 'bg-cyan-50 text-cyan-800 border-cyan-300 font-semibold'
    default:
      return 'bg-indigo-50 text-indigo-700 border-indigo-300 font-semibold'
  }
}

const logsClipboard = useClipboardFeedback<boolean>((key) => {
  copied.value = key === true
}, handleClipboardError)

function getCurrentLogExportText() {
  return selectedSource.value === 'cloudflared'
    ? filteredWsLogs.value.map((l) => `${l.time} ${l.message}`).join('\n')
    : filteredContainerLogs.value.join('\n')
}

function copyAllLogs() {
  const text = getCurrentLogExportText()
  if (!text) return
  return logsClipboard.copy(true, text)
}

function downloadLogs() {
  const text = getCurrentLogExportText()
  if (!text) return
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  const selectedContainer = containers.value.find((c) => c.id === selectedSource.value)
  const slug =
    selectedSource.value === 'cloudflared'
      ? 'tunnel'
      : (selectedContainer?.name || selectedSource.value).replace(/^\//, '').replace(/[^a-zA-Z0-9._-]+/g, '-')
  a.download = `${slug}-logs-${new Date().toISOString().slice(0, 10)}.log`
  a.click()
  URL.revokeObjectURL(url)
}

// ============================================================================
// 2. AUDIT TRAIL STATE
// ============================================================================
const auditEntries = ref<any[]>([])
const auditTotal = ref(0)
const auditPage = ref(0)
const auditLimit = ref(20)
const auditFilterAction = ref('')
const auditSearch = ref('')
const auditLoading = ref(false)
const auditError = ref('')
const auditCopied = ref(false)
const detailCopied = ref<'detail' | 'json' | null>(null)
const selectedAuditDetail = ref<any | null>(null)
const auditScope = createAsyncScope()

const auditActionGroups = [
  {
    label: 'Authentication',
    options: [
      { value: 'login', label: 'Logins' },
      { value: 'logout', label: 'Logouts' },
    ],
  },
  {
    label: 'Tunnel & Exposure',
    options: [
      { value: 'start', label: 'Tunnel Start' },
      { value: 'stop', label: 'Tunnel Stop' },
      { value: 'restart', label: 'Tunnel Restart' },
      { value: 'config_edit', label: 'Config Edits' },
      { value: 'cloudflare_routes_edit', label: 'Cloudflare Route Edits' },
      { value: 'cloudflare_dns_sync', label: 'Cloudflare DNS Sync' },
      { value: 'cloudflare_reconcile_networks', label: 'Ingress Network Heal' },
      { value: 'set_container_exposure', label: 'Container Exposure Changes' },
      { value: 'tailscale_up', label: 'Tailscale Up' },
      { value: 'tailscale_down', label: 'Tailscale Down' },
      { value: 'wireguard_control', label: 'WireGuard Control' },
    ],
  },
  {
    label: 'Projects & Compose',
    options: [
      { value: 'project_create', label: 'Project Created' },
      { value: 'project_up', label: 'Stack Compose Up' },
      { value: 'project_down', label: 'Stack Compose Down' },
      { value: 'project_restart', label: 'Stack Restart' },
      { value: 'project_deploy', label: 'Git Deployments' },
      { value: 'project_compose_save', label: 'Compose YAML Edits' },
      { value: 'project_env_save', label: 'Environment (.env) Edits' },
      { value: 'project_delete', label: 'Project Deleted' },
    ],
  },
  {
    label: 'Docker & System',
    options: [
      { value: 'docker_run', label: 'Docker Run Executed' },
      { value: 'self_update', label: 'DockTun Self-Update' },
      { value: 'update_channel', label: 'Update Channel Changed' },
      { value: 'system_backup_export', label: 'Backup Exported' },
      { value: 'system_backup_restore', label: 'Backup Restored' },
    ],
  },
]

async function fetchAudit() {
  const current = auditScope.begin()
  auditLoading.value = true
  auditError.value = ''
  try {
    const params = new URLSearchParams({
      limit: String(auditLimit.value),
      offset: String(auditPage.value * auditLimit.value),
    })
    if (auditFilterAction.value) params.set('action', auditFilterAction.value)
    const data = await apiFetch<{ entries: any[]; total: number }>(`/api/audit?${params}`)
    if (!current()) return
    auditEntries.value = data?.entries || []
    auditTotal.value = data?.total || 0
  } catch (err: any) {
    if (!current()) return
    auditError.value = err?.message || 'Failed to load audit records.'
  } finally {
    if (current()) {
      auditLoading.value = false
    }
  }
}

watch([auditFilterAction, auditLimit], () => {
  if (auditPage.value !== 0) {
    auditPage.value = 0
    return
  }
  if (activeTab.value === 'audit') fetchAudit()
})

watch(auditPage, () => {
  if (activeTab.value === 'audit') fetchAudit()
})

const filteredAuditEntries = computed(() => {
  if (!auditSearch.value.trim()) return auditEntries.value
  const q = auditSearch.value.trim().toLowerCase()
  return auditEntries.value.filter(
    (e) =>
      (e.action && e.action.toLowerCase().includes(q)) ||
      (e.detail && e.detail.toLowerCase().includes(q)) ||
      (e.ip_address && e.ip_address.toLowerCase().includes(q)) ||
      (e.created_at && e.created_at.toLowerCase().includes(q))
  )
})

const auditRangeLabel = computed(() => {
  if (!auditTotal.value) return '0 records'
  const start = auditPage.value * auditLimit.value + 1
  const end = Math.min(auditTotal.value, start + auditEntries.value.length - 1)
  if (end < start) return `${auditTotal.value} records`
  return `Showing ${start}–${end} of ${auditTotal.value}`
})

const formattedSelectedDetail = computed(() => formatAuditDetail(selectedAuditDetail.value?.detail || ''))

function getActionBadgeStyle(action: string) {
  switch (getAuditActionTone(action)) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200'
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200'
    case 'violet':
      return 'bg-violet-50 text-violet-700 border-violet-200'
    case 'indigo':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200'
    case 'cyan':
      return 'bg-cyan-50 text-cyan-700 border-cyan-200'
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-200'
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300'
  }
}

const auditClipboard = useClipboardFeedback<boolean>((key) => {
  auditCopied.value = key === true
}, handleClipboardError)

const detailClipboard = useClipboardFeedback<'detail' | 'json'>((key) => {
  detailCopied.value = key
}, handleClipboardError)

function copyAuditData() {
  if (!filteredAuditEntries.value.length) return
  return auditClipboard.copy(true, JSON.stringify(filteredAuditEntries.value, null, 2))
}

function exportAuditJson() {
  if (!filteredAuditEntries.value.length) return
  const jsonStr = JSON.stringify(filteredAuditEntries.value, null, 2)
  const blob = new Blob([jsonStr], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `docktun-audit-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function openAuditDetail(entry: any) {
  detailClipboard.reset()
  selectedAuditDetail.value = entry
}

function closeAuditDetail() {
  detailClipboard.reset()
  selectedAuditDetail.value = null
}

function resetAuditFilters() {
  auditFilterAction.value = ''
  auditSearch.value = ''
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && selectedAuditDetail.value) {
    closeAuditDetail()
  }
}

// Lifecycle Hooks
onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  await fetchContainers()
  const qContainer = (route.query.container as string) || ''
  if (qContainer) {
    const found = containers.value.find(
      (c) => c.id === qContainer || c.name === qContainer || c.name === qContainer.replace(/^\//, '')
    )
    if (found) {
      selectedSource.value = found.id
    }
  }
  if (activeTab.value === 'stream') {
    if (selectedSource.value === 'cloudflared') {
      connectWs()
    } else {
      fetchContainerLogs()
      startContainerPolling()
    }
  } else {
    fetchAudit()
  }
})

watch(
  () => route.query.container,
  (qContainer) => {
    if (!qContainer) return
    const found = containers.value.find(
      (c) => c.id === qContainer || c.name === qContainer || c.name === (qContainer as string).replace(/^\//, '')
    )
    if (found && selectedSource.value !== found.id) {
      selectedSource.value = found.id
    }
  }
)

watch(activeTab, (tab) => {
  logsClipboard.reset()
  auditClipboard.reset()
  if (tab === 'stream') {
    if (selectedSource.value === 'cloudflared') {
      if (!ws || ws.readyState !== WebSocket.OPEN) connectWs()
    } else {
      fetchContainerLogs()
      if (!containerPollTimer) startContainerPolling()
    }
  } else if (tab === 'audit') {
    stopContainerPolling()
    stopWs()
    wsStatus.value = 'STANDBY'
    fetchAudit()
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  if (clipboardErrTimer) clearTimeout(clipboardErrTimer)
  containerLogScope.dispose()
  auditScope.dispose()
  stopWs()
  stopContainerPolling()
})
</script>

<template>
  <div class="space-y-4 h-full flex flex-col">
    <!-- Header with Dual Tabs -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
      <div>
        <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">Activity & Telemetry</p>
        <div class="mt-0.5 flex flex-wrap items-center gap-2.5">
          <h1 class="text-xl lg:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <component :is="activeTab === 'stream' ? ScrollText : Shield" class="h-6 w-6 text-indigo-600" />
            <span>{{ activeTab === 'stream' ? 'Realtime Logs' : 'Audit Trail' }}</span>
          </h1>
          <span
            v-if="activeTab === 'stream'"
            class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
            :class="streamStatusBadgeClass"
          >
            <span
              class="h-1.5 w-1.5 rounded-full"
              :class="[streamDotClass, streamStatus.pulse ? 'animate-pulse' : '']"
            ></span>
            <span>{{ streamStatus.label }}</span>
          </span>
        </div>
        <p class="mt-1 text-xs text-slate-600">
          {{
            activeTab === 'stream'
              ? 'Inspect live Cloudflare Tunnel daemon output or tail stdout/stderr for individual Docker containers.'
              : 'Review security-sensitive actions, stack deployments, and configuration changes recorded in SQLite.'
          }}
        </p>
      </div>

      <!-- Segmented Tab Switcher -->
      <div class="flex items-center gap-2 self-start sm:self-center">
        <div class="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
          <button
            type="button"
            @click="setTab('stream')"
            class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all"
            :class="
              activeTab === 'stream'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900 border border-transparent'
            "
          >
            <ScrollText class="h-3.5 w-3.5" :class="activeTab === 'stream' ? 'text-indigo-600' : ''" />
            <span>Realtime Logs</span>
          </button>
          <button
            type="button"
            @click="setTab('audit')"
            class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all"
            :class="
              activeTab === 'audit'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900 border border-transparent'
            "
          >
            <Shield class="h-3.5 w-3.5" :class="activeTab === 'audit' ? 'text-indigo-600' : ''" />
            <span>Audit Trail</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Clipboard Error Feedback Banner -->
    <div
      v-if="clipboardError"
      role="alert"
      class="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
    >
      <div class="flex items-center gap-2">
        <AlertTriangle class="h-4 w-4 shrink-0 text-rose-600" />
        <span>{{ clipboardError }}</span>
      </div>
      <button type="button" @click="clipboardError = ''" class="text-rose-700 hover:text-rose-900" aria-label="Dismiss error">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 1: REALTIME LOGS STREAM                                           -->
    <!-- ===================================================================== -->
    <div v-if="activeTab === 'stream'" class="space-y-3 flex-1 flex flex-col min-h-0">
      <!-- Service Selector & Stream Controls -->
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <div class="flex flex-wrap items-center gap-2.5">
          <label for="log-source-select" class="text-xs text-slate-600 font-medium whitespace-nowrap">
            Log Source
          </label>
          <select
            id="log-source-select"
            v-model="selectedSource"
            class="cyber-input !py-1.5 !px-3 !text-xs font-mono !w-auto min-w-[230px] max-w-full bg-white"
          >
            <option value="cloudflared">Tunnel Daemon (cloudflared)</option>
            <optgroup v-if="containers.length" label="Docker Containers">
              <option v-for="c in containers" :key="c.id" :value="c.id">
                {{ c.name }}{{ c.status ? ` (${c.status})` : '' }}
              </option>
            </optgroup>
            <optgroup v-else label="Docker Containers (None found)">
              <option disabled value="">No containers available</option>
            </optgroup>
          </select>

          <button
            v-if="selectedSource === 'cloudflared' && streamStatus.canReconnect"
            type="button"
            @click="connectWs"
            class="cyber-btn-sm text-indigo-700 border-indigo-200 bg-indigo-50 hover:bg-indigo-100 gap-1"
          >
            <RefreshCw class="h-3 w-3" />
            <span>Reconnect</span>
          </button>

          <button
            type="button"
            @click="togglePauseStream"
            class="cyber-btn-sm gap-1"
            :class="streamPaused ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100' : ''"
            :title="streamPaused ? 'Resume live updates' : 'Pause live updates while inspecting'"
          >
            <Play v-if="streamPaused" class="h-3 w-3" />
            <Pause v-else class="h-3 w-3" />
            <span>
              {{ streamPaused ? (pausedQueue.length ? `Resume (+${pausedQueue.length})` : 'Resume') : 'Pause' }}
            </span>
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            @click="copyAllLogs"
            :disabled="visibleLogCount === 0"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3"
            title="Copy visible filtered logs"
          >
            <Check v-if="copied" class="h-3.5 w-3.5 text-emerald-600" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ copied ? 'Copied' : 'Copy' }}</span>
          </button>
          <button
            type="button"
            @click="downloadLogs"
            :disabled="visibleLogCount === 0"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3 text-indigo-700"
            title="Download visible logs as .log file"
          >
            <Download class="h-3.5 w-3.5" />
            <span>Download</span>
          </button>
          <button
            v-if="selectedSource === 'cloudflared'"
            type="button"
            @click="clearLogsBuffer"
            :disabled="logs.length === 0"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3"
            title="Clear current log buffer from view"
          >
            <Trash2 class="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
          <button
            v-else
            type="button"
            @click="fetchContainerLogs"
            :disabled="loadingContainerLogs"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3"
            title="Fetch latest container logs now"
          >
            <RotateCcw class="h-3.5 w-3.5" :class="loadingContainerLogs ? 'animate-spin' : ''" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <!-- Non-blocking Container Discovery Error -->
      <div
        v-if="containersError"
        role="status"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800"
      >
        <div class="flex items-center gap-2">
          <AlertTriangle class="h-4 w-4 shrink-0 text-amber-600" />
          <span>{{ containersError }}</span>
        </div>
        <button type="button" @click="fetchContainers" class="font-semibold underline hover:text-amber-950">
          Retry container list
        </button>
      </div>

      <!-- Filters & Search Toolbar -->
      <div class="flex flex-col md:flex-row gap-2.5 md:items-center justify-between">
        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter log level">
          <button
            v-for="lvl in (['all', 'error', 'warn', 'info'] as const)"
            :key="lvl"
            type="button"
            @click="filter = lvl"
            :class="getLevelPillClass(lvl)"
            class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs capitalize transition-colors"
          >
            <span>{{ lvl === 'all' ? 'All' : lvl === 'error' ? 'Errors' : lvl === 'warn' ? 'Warnings' : 'Info' }}</span>
            <span class="rounded bg-white/80 px-1.5 py-0.2 text-[10px] font-mono tabular-nums text-slate-600 border border-slate-200/70">
              {{ logLevelCounts[lvl] }}
            </span>
          </button>
        </div>

        <div class="flex flex-wrap gap-2.5 items-center">
          <div class="relative flex-1 sm:flex-initial">
            <Search class="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              v-model="search"
              @keydown.escape="search = ''"
              placeholder="Search logs (grep)…"
              class="cyber-input !py-1.5 pl-8 pr-7 sm:!w-60 !text-xs font-mono"
            />
            <button
              v-if="search"
              type="button"
              @click="search = ''"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              aria-label="Clear log search"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <label class="inline-flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap cursor-pointer select-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <input type="checkbox" v-model="wrapLines" class="rounded" />
            <WrapText class="h-3.5 w-3.5 text-slate-500" />
            <span>Wrap</span>
          </label>

          <label class="inline-flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap cursor-pointer select-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <input type="checkbox" v-model="autoScroll" class="rounded" />
            <ArrowDownToLine class="h-3.5 w-3.5 text-slate-500" />
            <span>Auto-tail</span>
          </label>
        </div>
      </div>

      <!-- Container Logs Error Alert -->
      <div
        v-if="selectedSource !== 'cloudflared' && containerLogsError"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
      >
        <div class="flex items-center gap-2">
          <AlertTriangle class="h-4 w-4 shrink-0 text-rose-600" />
          <span>{{ containerLogsError }}</span>
        </div>
        <button type="button" @click="fetchContainerLogs" class="cyber-btn-sm border-rose-300 bg-white text-rose-700 hover:bg-rose-100">
          Retry
        </button>
      </div>

      <!-- Log Viewer Box -->
      <div class="flex-1 cyber-card !p-0 flex flex-col overflow-hidden border border-slate-200 bg-white min-h-[440px] max-h-[68vh]">
        <div ref="logContainer" class="flex-1 overflow-auto font-mono text-xs divide-y divide-slate-100">
          <!-- 1. Cloudflared WS Stream -->
          <template v-if="selectedSource === 'cloudflared'">
            <div
              v-for="(log, i) in filteredWsLogs"
              :key="i"
              class="px-4 py-1.5 hover:bg-slate-50/90 flex items-start gap-3"
              :class="getLogRowClass(log.message)"
            >
              <span class="text-slate-400 whitespace-nowrap select-none tabular-nums shrink-0" :title="log.time">
                {{ log.time?.split('T')[1]?.slice(0, 8) || log.time || '--:--:--' }}
              </span>
              <span :class="wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'">{{ log.message }}</span>
            </div>

            <!-- Empty / Disconnected states for WS -->
            <div v-if="!filteredWsLogs.length" class="flex flex-col items-center justify-center text-center py-16 px-4 space-y-2.5">
              <template v-if="search.trim() || filter !== 'all'">
                <Search class="h-7 w-7 text-slate-300" />
                <p class="text-sm font-sans font-medium text-slate-700">No log lines match your filters</p>
                <p class="text-xs font-sans text-slate-500">
                  {{ totalLogLines }} buffered {{ totalLogLines === 1 ? 'line is' : 'lines are' }} hidden by the active level or search filter.
                </p>
                <button type="button" @click="resetLogFilters" class="cyber-btn-secondary !py-1.5 !px-3 text-xs font-sans">
                  Reset filters
                </button>
              </template>
              <template v-else-if="wsStatus === 'CLOSED' || wsStatus === 'DISCONNECTED'">
                <WifiOff class="h-7 w-7 text-rose-400" />
                <p class="text-sm font-sans font-medium text-slate-800">Tunnel log stream is disconnected</p>
                <p class="text-xs font-sans text-slate-500">
                  DockTun retries automatically every 3 seconds, or you can reconnect manually.
                </p>
                <button type="button" @click="connectWs" class="cyber-btn-secondary !py-1.5 !px-3 text-xs font-sans">
                  Reconnect now
                </button>
              </template>
              <template v-else>
                <ScrollText class="h-7 w-7 text-slate-300" />
                <p class="text-sm font-sans font-medium text-slate-700">
                  {{ wsStatus === 'CONNECTING' ? 'Connecting to cloudflared log stream…' : 'Connected — awaiting cloudflared output' }}
                </p>
                <p class="text-xs font-sans text-slate-500">
                  New tunnel daemon log entries will appear here automatically as they are emitted.
                </p>
              </template>
            </div>
          </template>

          <!-- 2. Individual Docker Container Output -->
          <template v-else>
            <div
              v-for="(line, idx) in filteredContainerLogs"
              :key="idx"
              class="px-4 py-1.5 hover:bg-slate-50/90 flex items-start gap-3"
              :class="getLogRowClass(line)"
            >
              <span class="text-slate-400 select-none text-[11px] w-9 text-right shrink-0 tabular-nums">{{ idx + 1 }}</span>
              <span :class="wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'">{{ line }}</span>
            </div>

            <div v-if="!filteredContainerLogs.length" class="flex flex-col items-center justify-center text-center py-16 px-4 space-y-2.5">
              <template v-if="loadingContainerLogs">
                <RotateCcw class="h-6 w-6 text-indigo-500 animate-spin" />
                <p class="text-sm font-sans font-medium text-slate-700">Loading container logs…</p>
              </template>
              <template v-else-if="containerLogsError">
                <AlertTriangle class="h-7 w-7 text-rose-400" />
                <p class="text-sm font-sans font-medium text-slate-800">Unable to display container logs</p>
                <p class="text-xs font-sans text-slate-500">{{ containerLogsError }}</p>
                <button type="button" @click="fetchContainerLogs" class="cyber-btn-secondary !py-1.5 !px-3 text-xs font-sans">
                  Retry
                </button>
              </template>
              <template v-else-if="search.trim() || filter !== 'all'">
                <Search class="h-7 w-7 text-slate-300" />
                <p class="text-sm font-sans font-medium text-slate-700">No container log lines match your filters</p>
                <p class="text-xs font-sans text-slate-500">
                  {{ totalLogLines }} fetched {{ totalLogLines === 1 ? 'line is' : 'lines are' }} hidden by the active level or search filter.
                </p>
                <button type="button" @click="resetLogFilters" class="cyber-btn-secondary !py-1.5 !px-3 text-xs font-sans">
                  Reset filters
                </button>
              </template>
              <template v-else>
                <ScrollText class="h-7 w-7 text-slate-300" />
                <p class="text-sm font-sans font-medium text-slate-700">No log output recorded yet</p>
                <p class="text-xs font-sans text-slate-500">
                  This container has not emitted stdout/stderr lines in the last 300 entries.
                </p>
              </template>
            </div>
          </template>
        </div>

        <!-- Log Viewer Footer Status Bar -->
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
          <div class="flex items-center gap-3 font-mono tabular-nums">
            <span>Showing {{ visibleLogCount }} of {{ totalLogLines }} {{ totalLogLines === 1 ? 'line' : 'lines' }}</span>
            <span v-if="streamPaused && pausedQueue.length" class="text-amber-700 font-semibold">
              · {{ pausedQueue.length }} new buffered
            </span>
          </div>
          <button
            type="button"
            @click="scrollToBottom"
            class="inline-flex items-center gap-1 font-medium text-indigo-700 hover:text-indigo-900"
          >
            <ArrowDownToLine class="h-3 w-3" />
            <span>Jump to latest</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ===================================================================== -->
    <!-- TAB 2: AUDIT TRAIL                                                    -->
    <!-- ===================================================================== -->
    <div v-else-if="activeTab === 'audit'" class="space-y-3 flex-1 flex flex-col min-h-0">
      <!-- Audit Filter Bar -->
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <div class="flex flex-wrap items-center gap-2.5">
          <label for="audit-action-select" class="text-xs text-slate-600 font-medium whitespace-nowrap">
            Action
          </label>
          <select
            id="audit-action-select"
            v-model="auditFilterAction"
            class="cyber-input !py-1.5 !px-3 !text-xs font-mono !w-auto min-w-[210px] bg-white"
          >
            <option value="">All Actions</option>
            <optgroup v-for="group in auditActionGroups" :key="group.label" :label="group.label">
              <option v-for="opt in group.options" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </optgroup>
          </select>

          <div class="relative flex-1 sm:flex-initial">
            <Search class="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              v-model="auditSearch"
              @keydown.escape="auditSearch = ''"
              placeholder="Filter page by detail, action, IP…"
              class="cyber-input !py-1.5 pl-8 pr-7 !text-xs font-mono w-56 sm:w-64"
            />
            <button
              v-if="auditSearch"
              type="button"
              @click="auditSearch = ''"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              aria-label="Clear audit search"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            @click="copyAuditData"
            :disabled="!filteredAuditEntries.length"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3"
            title="Copy visible audit entries as JSON"
          >
            <Check v-if="auditCopied" class="h-3.5 w-3.5 text-emerald-600" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ auditCopied ? 'Copied' : 'Copy JSON' }}</span>
          </button>
          <button
            type="button"
            @click="exportAuditJson"
            :disabled="!filteredAuditEntries.length"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3 text-indigo-700"
            title="Export visible audit entries to a JSON file"
          >
            <Download class="h-3.5 w-3.5" />
            <span>Export</span>
          </button>
          <button
            type="button"
            @click="fetchAudit"
            :disabled="auditLoading"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5 !py-1.5 !px-3"
            title="Refresh audit records"
          >
            <RotateCcw class="h-3.5 w-3.5" :class="auditLoading ? 'animate-spin' : ''" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <!-- Audit Error Banner -->
      <div
        v-if="auditError"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
      >
        <div class="flex items-center gap-2">
          <AlertTriangle class="h-4 w-4 shrink-0 text-rose-600" />
          <span>{{ auditError }}</span>
        </div>
        <button type="button" @click="fetchAudit" class="cyber-btn-sm border-rose-300 bg-white text-rose-700 hover:bg-rose-100">
          Retry
        </button>
      </div>

      <!-- Active Filter Indicator -->
      <div
        v-if="auditSearch.trim() || auditFilterAction"
        class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1"
      >
        <span>
          Showing <strong class="text-slate-900">{{ filteredAuditEntries.length }}</strong>
          matching {{ filteredAuditEntries.length === 1 ? 'entry' : 'entries' }} on this page
          <span v-if="auditFilterAction"> · Action: <code class="font-mono text-indigo-700">{{ auditFilterAction }}</code></span>
        </span>
        <button type="button" @click="resetAuditFilters" class="text-indigo-700 hover:underline font-medium">
          Clear filters
        </button>
      </div>

      <!-- Audit Table -->
      <div class="cyber-card !p-0 overflow-x-auto border border-slate-200 bg-white flex-1 min-h-[420px]">
        <table class="w-full text-xs">
          <thead>
            <tr class="border-b border-slate-200 bg-slate-50/90 text-left">
              <th class="px-4 py-3 text-[11px] text-slate-600 uppercase tracking-wider font-semibold">Timestamp</th>
              <th class="px-4 py-3 text-[11px] text-slate-600 uppercase tracking-wider font-semibold">Action</th>
              <th class="px-4 py-3 text-[11px] text-slate-600 uppercase tracking-wider font-semibold">Detail</th>
              <th class="px-4 py-3 text-[11px] text-slate-600 uppercase tracking-wider font-semibold hidden md:table-cell">Origin IP</th>
              <th class="px-4 py-3 text-[11px] text-slate-600 uppercase tracking-wider font-semibold text-right">Inspect</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="e in filteredAuditEntries"
              :key="e.id"
              @click="openAuditDetail(e)"
              class="hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <td class="px-4 py-2.5 text-slate-600 whitespace-nowrap font-mono tabular-nums" :title="e.created_at">
                {{ formatTimestampLabel(e.created_at) }}
              </td>
              <td class="px-4 py-2.5 whitespace-nowrap">
                <span
                  class="inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider"
                  :class="getActionBadgeStyle(e.action)"
                >
                  {{ e.action }}
                </span>
              </td>
              <td class="px-4 py-2.5 text-slate-700 max-w-md font-mono" :title="e.detail">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="truncate">{{ e.detail?.split('\n')[0] || '—' }}</span>
                  <span
                    v-if="e.detail && e.detail.includes('\n')"
                    class="shrink-0 rounded bg-slate-100 border border-slate-200 px-1.5 py-0.2 text-[10px] text-slate-600"
                  >
                    +{{ e.detail.split('\n').length - 1 }} lines
                  </span>
                </div>
              </td>
              <td class="px-4 py-2.5 text-slate-600 hidden md:table-cell whitespace-nowrap font-mono">
                {{ e.ip_address || 'local' }}
              </td>
              <td class="px-4 py-2.5 text-right whitespace-nowrap">
                <button
                  type="button"
                  @click.stop="openAuditDetail(e)"
                  class="cyber-btn-sm text-indigo-700 hover:text-indigo-900 hover:bg-indigo-50 border-slate-200"
                  title="View full audit payload and output"
                >
                  <Eye class="h-3 w-3 mr-1" />
                  <span>View</span>
                </button>
              </td>
            </tr>
            <tr v-if="!filteredAuditEntries.length">
              <td colspan="5" class="px-4 py-16 text-center">
                <div class="flex flex-col items-center justify-center space-y-2.5">
                  <template v-if="auditLoading">
                    <RotateCcw class="h-6 w-6 text-indigo-500 animate-spin" />
                    <p class="text-sm font-medium text-slate-700">Loading audit records…</p>
                  </template>
                  <template v-else-if="auditError">
                    <AlertTriangle class="h-7 w-7 text-rose-400" />
                    <p class="text-sm font-medium text-slate-800">Could not load audit trail</p>
                    <button type="button" @click="fetchAudit" class="cyber-btn-secondary !py-1.5 !px-3 text-xs">
                      Retry
                    </button>
                  </template>
                  <template v-else-if="auditFilterAction || auditSearch.trim()">
                    <Shield class="h-7 w-7 text-slate-300" />
                    <p class="text-sm font-medium text-slate-700">No audit records match your filters</p>
                    <p class="text-xs text-slate-500">Try clearing the action filter or page search query.</p>
                    <button type="button" @click="resetAuditFilters" class="cyber-btn-secondary !py-1.5 !px-3 text-xs">
                      Clear filters
                    </button>
                  </template>
                  <template v-else>
                    <Shield class="h-7 w-7 text-slate-300" />
                    <p class="text-sm font-medium text-slate-700">No audit events recorded yet</p>
                    <p class="text-xs text-slate-500">State-changing operations and logins will appear here.</p>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pagination Footer -->
      <div class="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 px-1">
        <div class="flex flex-wrap items-center gap-3">
          <span class="font-mono tabular-nums">{{ auditRangeLabel }}</span>
          <span class="text-slate-300">|</span>
          <div class="flex items-center gap-1.5">
            <label for="audit-limit-select">Per page:</label>
            <select
              id="audit-limit-select"
              v-model.number="auditLimit"
              class="cyber-input !py-1 !px-2 !text-xs !w-auto bg-white font-mono"
            >
              <option :value="10">10</option>
              <option :value="20">20</option>
              <option :value="50">50</option>
              <option :value="100">100</option>
            </select>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <span class="font-mono text-slate-500 mr-1 tabular-nums">
            Page {{ auditPage + 1 }} of {{ Math.max(1, Math.ceil(auditTotal / auditLimit)) }}
          </span>
          <button
            type="button"
            @click="auditPage--"
            :disabled="auditPage === 0 || auditLoading"
            class="cyber-btn-secondary !px-3 !py-1.5 text-xs flex items-center gap-1"
          >
            <ChevronLeft class="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            @click="auditPage++"
            :disabled="(auditPage + 1) * auditLimit >= auditTotal || auditLoading"
            class="cyber-btn-secondary !px-3 !py-1.5 text-xs flex items-center gap-1"
          >
            <span>Next</span>
            <ChevronRight class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>

    <!-- Audit Detail Modal -->
    <div
      v-if="selectedAuditDetail"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-modal-title"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
      @click.self="closeAuditDetail"
    >
      <div class="cyber-card max-w-2xl w-full max-h-[85vh] flex flex-col border-slate-200 shadow-xl p-5 space-y-4">
        <div class="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="rounded-lg bg-indigo-50 p-1.5 text-indigo-600 border border-indigo-200/70">
              <Shield class="h-4 w-4" />
            </div>
            <div class="min-w-0">
              <h3 id="audit-modal-title" class="text-sm font-bold text-slate-900 font-mono truncate">
                Audit Event #{{ selectedAuditDetail.id }}
              </h3>
              <p class="text-[11px] text-slate-500" :title="selectedAuditDetail.created_at">
                {{ formatTimestampLabel(selectedAuditDetail.created_at) }}
              </p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              @click="detailClipboard.copy('json', JSON.stringify(selectedAuditDetail, null, 2))"
              class="cyber-btn-sm gap-1"
              title="Copy full audit event JSON"
            >
              <Check v-if="detailCopied === 'json'" class="h-3 w-3 text-emerald-600" />
              <Copy v-else class="h-3 w-3" />
              <span>{{ detailCopied === 'json' ? 'Copied' : 'Copy JSON' }}</span>
            </button>
            <button
              type="button"
              @click="closeAuditDetail"
              class="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition"
              aria-label="Close audit detail"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Action</span>
            <span
              class="mt-1 inline-flex rounded-md border px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider"
              :class="getActionBadgeStyle(selectedAuditDetail.action)"
            >
              {{ selectedAuditDetail.action }}
            </span>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Raw Timestamp (UTC)</span>
            <span class="mt-1 block font-mono text-slate-800 tabular-nums">{{ selectedAuditDetail.created_at }}</span>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Origin IP</span>
            <span class="mt-1 block font-mono text-slate-800">{{ selectedAuditDetail.ip_address || 'local' }}</span>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <span class="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">User ID</span>
            <span class="mt-1 block font-mono text-slate-800">{{ selectedAuditDetail.user_id || 'System / Anonymous' }}</span>
          </div>
        </div>

        <div class="space-y-1.5 flex-1 flex flex-col min-h-0">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-[10px] font-semibold uppercase tracking-widest text-slate-600">
                Action Detail & Output Payload
              </span>
              <span
                v-if="formattedSelectedDetail.isJson"
                class="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 text-[10px] font-mono text-indigo-700"
              >
                JSON
              </span>
            </div>
            <button
              v-if="selectedAuditDetail.detail"
              type="button"
              @click="detailClipboard.copy('detail', formattedSelectedDetail.formatted)"
              class="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:text-indigo-900"
            >
              <Check v-if="detailCopied === 'detail'" class="h-3 w-3 text-emerald-600" />
              <Copy v-else class="h-3 w-3" />
              <span>{{ detailCopied === 'detail' ? 'Copied detail' : 'Copy detail' }}</span>
            </button>
          </div>
          <pre
            v-if="selectedAuditDetail.detail"
            class="flex-1 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words max-h-80 leading-relaxed"
          >{{ formattedSelectedDetail.formatted }}</pre>
          <div
            v-else
            class="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-xs text-slate-500"
          >
            No additional detail or command output was recorded for this event.
          </div>
        </div>

        <div class="flex justify-end pt-1">
          <button
            type="button"
            @click="closeAuditDetail"
            class="cyber-btn-secondary !px-4 !py-1.5 text-xs"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
