<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Activity,
  Cpu,
  Layers,
  HardDrive,
  Clock,
  Search,
  RotateCcw,
  ExternalLink,
  FileText,
  Server,
  Pause,
  Globe,
  Radio,
  Zap,
  AlertTriangle,
  WifiOff,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Plus,
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { createAsyncScope } from '../lib/async-lifecycle.mjs'
import {
  isContainerRunning,
  getContainerStateTone,
  formatBinaryBytes,
  formatPercent,
  formatUptime,
  formatWindowDuration,
  summarizeHostCpu,
  generateSparkline,
  getUsageBarClass,
  getUsageTextClass,
  filterAndSortContainers,
  getTelemetryStatus,
  getTunnelTelemetryState,
  formatResponseCodeEntries,
} from '../lib/metrics-view.mjs'

interface HostMetrics {
  cpus: number
  load_avg: [number, number, number]
  total_cpu_percent: number
  cpu_available: boolean
  mem_total: number
  mem_used: number
  mem_free: number
  mem_percent: number
  disk_total: number
  disk_used: number
  disk_free: number
  disk_percent: number
  uptime_seconds: number
  containers_total: number
  containers_running: number
  containers_stopped: number
}

interface ContainerMetric {
  id: string
  name: string
  image: string
  state: string
  status: string
  project?: string
  cpu_percent: string
  cpu_num: number
  mem_usage: string
  mem_limit: string
  mem_bytes: number
  mem_limit_bytes: number
  mem_percent: number
  net_io: string
  block_io: string
  pids: number
}

interface MetricsData {
  host: HostMetrics
  docker_available?: boolean
  docker_error?: string
  containers: ContainerMetric[]
  tunnel_running?: boolean
  tunnel_available?: boolean
  total_requests?: number
  active_connections?: number
  ha_connections?: number
  colo_locations?: string[]
  response_codes?: Record<string, number>
}

interface TrendPoint {
  value: number
  ts: number
}

type SortOption = 'cpu_desc' | 'cpu_asc' | 'mem_desc' | 'mem_asc' | 'pids' | 'name' | 'name_desc'

const MAX_TREND_POINTS = 30

const route = useRoute()
const router = useRouter()
const { apiFetch } = useApi()
const scope = createAsyncScope()

// Data state
const metrics = ref<MetricsData | null>(null)
const loading = ref(true)
const refreshing = ref(false)
const fetchError = ref('')
const lastUpdated = ref<Date | null>(null)

// History buffers for sparklines (up to 30 points with timestamps)
const cpuHistory = ref<TrendPoint[]>([])
const memHistory = ref<TrendPoint[]>([])

// Controls
const updateInterval = ref<number>(5000)
let pollTimer: ReturnType<typeof setTimeout> | null = null
let mounted = false

// Filters & Sorting
const searchQuery = ref('')
const stackFilter = ref('all')
const stateFilter = ref<'all' | 'running' | 'stopped'>('all')
const sortBy = ref<SortOption>('cpu_desc')

// Targeted container from query string
const targetedContainer = computed(() => {
  const q = route.query.container
  return typeof q === 'string' ? q.trim() : ''
})

function clearPollTimer() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function scheduleNextPoll() {
  clearPollTimer()
  if (!mounted || updateInterval.value <= 0 || document.hidden) return
  pollTimer = setTimeout(() => {
    void fetchMetrics(true)
  }, updateInterval.value)
}

async function fetchMetrics(silent = false) {
  if (!mounted) return
  if (silent && (refreshing.value || document.hidden)) return
  clearPollTimer()

  const isCurrent = scope.begin()
  if (!silent && !metrics.value) {
    loading.value = true
  }
  refreshing.value = true

  try {
    const data: MetricsData = await apiFetch('/api/metrics')
    if (!isCurrent()) return

    metrics.value = data
    fetchError.value = ''
    const now = Date.now()
    lastUpdated.value = new Date(now)

    const cpuSummary = summarizeHostCpu(data.host, data.containers)
    if (cpuSummary.available && cpuSummary.capacityPercent !== null) {
      cpuHistory.value.push({ value: cpuSummary.capacityPercent, ts: now })
      if (cpuHistory.value.length > MAX_TREND_POINTS) cpuHistory.value.shift()
    } else if (cpuSummary.available && cpuSummary.rawPercent !== null) {
      cpuHistory.value.push({ value: cpuSummary.rawPercent, ts: now })
      if (cpuHistory.value.length > MAX_TREND_POINTS) cpuHistory.value.shift()
    }

    if ((data.host?.mem_total || 0) > 0 && Number.isFinite(data.host?.mem_percent)) {
      memHistory.value.push({ value: data.host.mem_percent, ts: now })
      if (memHistory.value.length > MAX_TREND_POINTS) memHistory.value.shift()
    }
  } catch (err: any) {
    if (!isCurrent()) return
    fetchError.value = err?.message || 'Unable to reach telemetry endpoint.'
  } finally {
    if (isCurrent()) {
      loading.value = false
      refreshing.value = false
      scheduleNextPoll()
    }
  }
}

function setIntervalRate(ms: number) {
  updateInterval.value = ms
  if (ms > 0 && !document.hidden) {
    void fetchMetrics(true)
  } else {
    clearPollTimer()
  }
}

function clearTrendHistory() {
  cpuHistory.value = []
  memHistory.value = []
}

// Derived telemetry summaries
const telemetryStatus = computed(() =>
  getTelemetryStatus({
    loading: loading.value,
    hasData: Boolean(metrics.value),
    error: fetchError.value,
    updateInterval: updateInterval.value,
    dockerAvailable: metrics.value?.docker_available !== false,
  })
)

const dockerOffline = computed(() => Boolean(metrics.value && metrics.value.docker_available === false))

const cpuSummary = computed(() => summarizeHostCpu(metrics.value?.host, metrics.value?.containers || []))

const hasMemoryData = computed(() => (metrics.value?.host?.mem_total || 0) > 0)
const hasDiskData = computed(() => (metrics.value?.host?.disk_total || 0) > 0)

const cpuSparkline = computed(() =>
  generateSparkline(cpuHistory.value.map((p) => p.value))
)
const memSparkline = computed(() =>
  generateSparkline(memHistory.value.map((p) => p.value))
)

const cpuTrendWindow = computed(() => {
  if (cpuHistory.value.length < 2) return ''
  return formatWindowDuration(cpuHistory.value[cpuHistory.value.length - 1].ts - cpuHistory.value[0].ts)
})

const memTrendWindow = computed(() => {
  if (memHistory.value.length < 2) return ''
  return formatWindowDuration(memHistory.value[memHistory.value.length - 1].ts - memHistory.value[0].ts)
})

const fleetExtraCounts = computed(() => {
  const list = metrics.value?.containers || []
  let paused = 0
  let restarting = 0
  for (const c of list) {
    const tone = getContainerStateTone(c).label
    if (tone === 'paused') paused++
    else if (tone === 'restarting') restarting++
  }
  return { paused, restarting }
})

// Available Stacks for Filter
const availableStacks = computed(() => {
  if (!metrics.value?.containers) return []
  const set = new Set<string>()
  for (const c of metrics.value.containers) {
    if (c.project) set.add(c.project)
  }
  return Array.from(set).sort()
})

const hasActiveFilters = computed(
  () => searchQuery.value.trim() !== '' || stackFilter.value !== 'all' || stateFilter.value !== 'all'
)

function resetFilters() {
  searchQuery.value = ''
  stackFilter.value = 'all'
  stateFilter.value = 'all'
}

// Filtered and sorted containers
const filteredContainers = computed<ContainerMetric[]>(() =>
  filterAndSortContainers(metrics.value?.containers || [], {
    searchQuery: searchQuery.value,
    stackFilter: stackFilter.value,
    stateFilter: stateFilter.value,
    sortBy: sortBy.value,
  })
)

const targetedContainerStatus = computed<'none' | 'visible' | 'filtered' | 'missing'>(() => {
  if (!targetedContainer.value || !metrics.value) return 'none'
  const exists = (metrics.value.containers || []).some((c) => c.name === targetedContainer.value)
  if (!exists) return 'missing'
  const visible = filteredContainers.value.some((c) => c.name === targetedContainer.value)
  return visible ? 'visible' : 'filtered'
})

// Tunnel state & response codes
const tunnelState = computed(() => getTunnelTelemetryState(metrics.value))
const responseCodeEntries = computed(() => formatResponseCodeEntries(metrics.value?.response_codes))

function toggleHeaderSort(column: 'name' | 'cpu' | 'mem' | 'pids') {
  if (column === 'name') {
    sortBy.value = sortBy.value === 'name' ? 'name_desc' : 'name'
  } else if (column === 'cpu') {
    sortBy.value = sortBy.value === 'cpu_desc' ? 'cpu_asc' : 'cpu_desc'
  } else if (column === 'mem') {
    sortBy.value = sortBy.value === 'mem_desc' ? 'mem_asc' : 'mem_desc'
  } else if (column === 'pids') {
    sortBy.value = 'pids'
  }
}

// Scroll targeted container into view (desktop row or mobile card)
function scrollToTarget() {
  if (!targetedContainer.value) return
  nextTick(() => {
    const candidates = [
      document.getElementById(`metric-container-${targetedContainer.value}`),
      document.getElementById(`metric-container-mobile-${targetedContainer.value}`),
    ]
    const visible = candidates.find((el) => el && el.offsetParent !== null) || candidates.find(Boolean)
    if (visible) {
      visible.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  })
}

watch(targetedContainer, () => {
  scrollToTarget()
})

function onVisibilityChange() {
  if (document.hidden) {
    clearPollTimer()
  } else if (updateInterval.value > 0) {
    void fetchMetrics(true)
  }
}

onMounted(async () => {
  mounted = true
  document.addEventListener('visibilitychange', onVisibilityChange)
  await fetchMetrics()
  if (mounted && targetedContainer.value) {
    setTimeout(scrollToTarget, 250)
  }
})

onUnmounted(() => {
  mounted = false
  scope.dispose()
  clearPollTimer()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

function clearTarget() {
  const query = { ...route.query }
  delete query.container
  router.replace({ query })
}

function formatLoad(load?: [number, number, number]): string {
  if (!load) return '—'
  return `${(load[0] ?? 0).toFixed(2)}, ${(load[1] ?? 0).toFixed(2)}, ${(load[2] ?? 0).toFixed(2)}`
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header with Live Interval Controls -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div class="flex items-start sm:items-center gap-3">
        <div class="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 shrink-0">
          <Activity class="h-5 w-5" />
        </div>
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-xl font-bold tracking-tight text-slate-900">
              System & Container Metrics
            </h1>
            <span
              class="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-0.5 rounded-full border"
              :class="telemetryStatus.pillClass"
            >
              <Radio
                class="h-2.5 w-2.5"
                :class="[telemetryStatus.dotClass, telemetryStatus.pulse ? 'animate-pulse' : '']"
              />
              {{ telemetryStatus.label }}
            </span>
          </div>
          <p class="text-xs text-slate-600 mt-0.5">
            Real-time host compute capacity, memory footprints, and per-container resource usage
            <span v-if="lastUpdated" class="font-mono text-slate-500">
              · Updated {{ lastUpdated.toLocaleTimeString() }}
            </span>
          </p>
        </div>
      </div>

      <!-- Controls: Refresh Cadence, Reset Trend & Manual Trigger -->
      <div class="flex items-center gap-2 flex-wrap">
        <div
          class="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-mono"
          role="group"
          aria-label="Telemetry refresh interval"
        >
          <button
            @click="setIntervalRate(2000)"
            :class="updateInterval === 2000 ? 'bg-white shadow-sm text-indigo-600 font-semibold' : 'text-slate-600 hover:text-slate-900'"
            class="px-2.5 py-1.5 rounded-md transition"
            title="Refresh every 2 seconds"
          >
            2s
          </button>
          <button
            @click="setIntervalRate(5000)"
            :class="updateInterval === 5000 ? 'bg-white shadow-sm text-indigo-600 font-semibold' : 'text-slate-600 hover:text-slate-900'"
            class="px-2.5 py-1.5 rounded-md transition"
            title="Refresh every 5 seconds"
          >
            5s
          </button>
          <button
            @click="setIntervalRate(10000)"
            :class="updateInterval === 10000 ? 'bg-white shadow-sm text-indigo-600 font-semibold' : 'text-slate-600 hover:text-slate-900'"
            class="px-2.5 py-1.5 rounded-md transition"
            title="Refresh every 10 seconds"
          >
            10s
          </button>
          <button
            @click="setIntervalRate(0)"
            :class="updateInterval === 0 ? 'bg-white shadow-sm text-rose-600 font-semibold' : 'text-slate-600 hover:text-slate-900'"
            class="px-2.5 py-1.5 rounded-md transition flex items-center gap-1"
            title="Pause auto-refresh"
          >
            <Pause v-if="updateInterval === 0" class="h-3 w-3" />
            <span>Pause</span>
          </button>
        </div>

        <button
          v-if="cpuHistory.length > 0 || memHistory.length > 0"
          @click="clearTrendHistory"
          class="cyber-btn-secondary text-xs py-1.5 px-2.5 text-slate-600 hover:text-slate-900"
          title="Clear sparkline sample history"
        >
          Clear Trend
        </button>

        <button
          @click="fetchMetrics(false)"
          :disabled="refreshing"
          class="cyber-btn-secondary text-xs flex items-center gap-1.5 py-1.5 px-3 text-slate-700 hover:text-slate-900"
          title="Refresh metrics immediately"
        >
          <RotateCcw class="h-3.5 w-3.5" :class="refreshing ? 'animate-spin text-indigo-600' : ''" />
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <!-- Disconnected Full Error State (when no cached metrics exist yet) -->
    <div
      v-if="fetchError && !metrics && !loading"
      role="alert"
      class="cyber-card border-rose-200 bg-rose-50/70 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div class="flex items-start gap-3">
        <div class="p-2 rounded-lg bg-rose-100 text-rose-700 shrink-0">
          <WifiOff class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-sm font-semibold text-rose-900">Telemetry Disconnected</h2>
          <p class="text-xs text-rose-800 mt-1">{{ fetchError }}</p>
          <p class="text-[11px] text-rose-700/80 mt-1 font-mono">
            Verify the DockTun backend is reachable and retry.
          </p>
        </div>
      </div>
      <button @click="fetchMetrics(false)" :disabled="refreshing" class="cyber-btn shrink-0">
        <RotateCcw class="h-3.5 w-3.5 mr-1.5" :class="refreshing ? 'animate-spin' : ''" />
        Retry Now
      </button>
    </div>

    <!-- Stale Snapshot Warning Banner (when background refresh fails after prior success) -->
    <div
      v-else-if="fetchError && metrics"
      role="alert"
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-amber-200 bg-amber-50/80 text-amber-900 text-xs"
    >
      <div class="flex items-start sm:items-center gap-2.5">
        <AlertTriangle class="h-4 w-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
        <div>
          <span class="font-semibold">Telemetry refresh failed:</span>
          <span class="ml-1">{{ fetchError }}</span>
          <span v-if="lastUpdated" class="font-mono text-amber-800/80 ml-1.5">
            (Showing last snapshot from {{ lastUpdated.toLocaleTimeString() }})
          </span>
        </div>
      </div>
      <button
        @click="fetchMetrics(false)"
        :disabled="refreshing"
        class="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 transition shrink-0 self-start sm:self-auto"
      >
        Retry
      </button>
    </div>

    <!-- Docker Daemon Offline Warning Banner -->
    <div
      v-if="dockerOffline"
      role="status"
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-amber-200 bg-amber-50/70 text-amber-900 text-xs"
    >
      <div class="flex items-start sm:items-center gap-2.5">
        <AlertTriangle class="h-4 w-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
        <div>
          <span class="font-semibold">Docker Engine Unavailable:</span>
          <span class="ml-1">
            {{ metrics?.docker_error || 'Unable to query container inventory or stats from Docker daemon.' }}
          </span>
          <span class="text-amber-800/80 ml-1">Host OS metrics remain visible below.</span>
        </div>
      </div>
      <button
        @click="fetchMetrics(false)"
        :disabled="refreshing"
        class="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 font-medium hover:bg-amber-100 transition shrink-0 self-start sm:self-auto"
      >
        Reconnect
      </button>
    </div>

    <!-- Targeted Container Deep-Link Alert Banner -->
    <div
      v-if="targetedContainer"
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/70 text-indigo-900 text-xs shadow-sm"
    >
      <div class="flex items-center gap-2.5 flex-wrap">
        <div class="p-1 rounded-lg bg-indigo-600 text-white shrink-0">
          <Zap class="h-3.5 w-3.5" />
        </div>
        <div>
          <span class="font-semibold">Focused Container:</span>
          <span class="font-mono ml-1.5 px-1.5 py-0.5 rounded bg-white border border-indigo-300 font-bold text-indigo-700">
            {{ targetedContainer }}
          </span>
          <span v-if="targetedContainerStatus === 'visible'" class="text-indigo-700/85 ml-2">
            Highlighted in container telemetry below
          </span>
          <span v-else-if="targetedContainerStatus === 'filtered'" class="text-amber-800 ml-2">
            Hidden by active table filters
          </span>
          <span v-else-if="targetedContainerStatus === 'missing'" class="text-rose-700 ml-2">
            Not found in current host inventory
          </span>
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          v-if="targetedContainerStatus === 'filtered'"
          @click="resetFilters(); scrollToTarget()"
          class="px-2.5 py-1 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700 transition"
        >
          Reset Filters to Reveal
        </button>
        <button
          @click="clearTarget"
          class="text-indigo-700 hover:text-indigo-900 font-medium underline px-2 py-1 rounded hover:bg-indigo-100 transition"
        >
          Clear Focus
        </button>
      </div>
    </div>

    <!-- Top Telemetry KPI Cards -->
    <div v-if="metrics || loading" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      <!-- 1. CPU Workload & Cores -->
      <div class="cyber-card flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between text-slate-600">
            <span class="text-[11px] font-semibold uppercase tracking-wider">Container CPU Capacity</span>
            <div class="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-600">
              <Cpu class="h-4 w-4" />
            </div>
          </div>

          <div class="mt-3 flex items-baseline justify-between gap-2">
            <div class="flex items-baseline gap-1.5 min-w-0">
              <span class="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                {{
                  dockerOffline
                    ? '—'
                    : cpuSummary.capacityPercent !== null
                      ? formatPercent(cpuSummary.capacityPercent)
                      : cpuSummary.rawPercent !== null
                        ? formatPercent(cpuSummary.rawPercent)
                        : '—'
                }}
              </span>
              <span class="text-xs text-slate-500 font-mono truncate">
                {{ cpuSummary.cpus ? `of ${cpuSummary.cpus} vCPUs` : '100% = 1 core' }}
              </span>
            </div>
            <span class="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
              {{ cpuSummary.cpus || '—' }} vCPUs
            </span>
          </div>

          <div class="mt-2 flex items-center justify-between text-[11px] font-mono text-slate-600 gap-2">
            <span v-if="dockerOffline" class="text-amber-700">Docker daemon offline</span>
            <span v-else-if="cpuSummary.runningCount === 0">No running containers</span>
            <span v-else-if="!cpuSummary.available" class="text-amber-700">
              Sampling ({{ cpuSummary.sampledCount }}/{{ cpuSummary.runningCount }} running)…
            </span>
            <span v-else>
              Sum: {{ cpuSummary.rawPercent?.toFixed(1) }}% ({{ cpuSummary.coresUsed?.toFixed(2) }} cores)
            </span>
          </div>

          <div class="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Host Load (1/5/15m):</span>
            <span class="font-semibold text-slate-700 tabular-nums">{{ formatLoad(metrics?.host?.load_avg) }}</span>
          </div>
        </div>

        <div class="mt-4 space-y-2 border-t border-slate-200/80 pt-3">
          <div class="h-12 w-full flex flex-col justify-end">
            <template v-if="cpuSparkline.path">
              <div class="flex items-center justify-between text-[10px] font-mono text-slate-500 mb-0.5">
                <span>{{ cpuHistory.length }} pts{{ cpuTrendWindow ? ` (${cpuTrendWindow})` : '' }}</span>
                <span>Peak {{ formatPercent(cpuSparkline.max) }}</span>
              </div>
              <svg class="w-full h-8 overflow-visible" viewBox="0 0 240 44" preserveAspectRatio="none" aria-label="CPU capacity trend sparkline">
                <defs>
                  <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#6366f1" stop-opacity="0.3" />
                    <stop offset="100%" stop-color="#6366f1" stop-opacity="0.0" />
                  </linearGradient>
                </defs>
                <path :d="cpuSparkline.area" fill="url(#cpuGrad)" />
                <path :d="cpuSparkline.path" fill="none" stroke="#6366f1" stroke-width="2" stroke-linecap="round" />
              </svg>
            </template>
            <div v-else class="h-full rounded-md border border-dashed border-slate-200 flex items-center justify-center text-[10px] font-mono text-slate-500">
              {{ updateInterval === 0 ? 'Trend paused — refresh to sample' : `Collecting trend (${cpuHistory.length}/2)…` }}
            </div>
          </div>
          <div
            class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Host CPU capacity"
            :aria-valuenow="Math.round(cpuSummary.barPercent)"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full transition-all duration-300 rounded-full"
              :class="getUsageBarClass(cpuSummary.barPercent, 'cpu')"
              :style="{ width: `${cpuSummary.barPercent}%` }"
            ></div>
          </div>
        </div>
      </div>

      <!-- 2. Host RAM Usage -->
      <div class="cyber-card flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between text-slate-600">
            <span class="text-[11px] font-semibold uppercase tracking-wider">Host Memory</span>
            <div class="p-1.5 rounded-lg bg-purple-500/10 text-purple-600">
              <Layers class="h-4 w-4" />
            </div>
          </div>

          <div class="mt-3 flex items-baseline justify-between gap-2">
            <div class="flex items-baseline gap-1.5 min-w-0">
              <span class="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                {{ hasMemoryData ? formatBinaryBytes(metrics?.host?.mem_used) : '—' }}
              </span>
              <span v-if="hasMemoryData" class="text-xs text-slate-500 font-mono truncate">
                / {{ formatBinaryBytes(metrics?.host?.mem_total) }}
              </span>
            </div>
            <span
              class="text-xs font-mono font-semibold px-2 py-0.5 rounded border shrink-0"
              :class="hasMemoryData ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-slate-100 text-slate-500 border-slate-200'"
            >
              {{ hasMemoryData ? formatPercent(metrics?.host?.mem_percent) : 'N/A' }}
            </span>
          </div>

          <div class="mt-2 flex items-center justify-between text-[11px] font-mono text-slate-600">
            <span>Free / Available:</span>
            <span class="font-semibold" :class="hasMemoryData ? 'text-emerald-600' : 'text-slate-400'">
              {{ hasMemoryData ? formatBinaryBytes(metrics?.host?.mem_free) : 'Unavailable' }}
            </span>
          </div>
          <div class="mt-1 text-[11px] font-mono text-slate-500">
            Binary IEC units (1 GiB = 1024 MiB)
          </div>
        </div>

        <div class="mt-4 space-y-2 border-t border-slate-200/80 pt-3">
          <div class="h-12 w-full flex flex-col justify-end">
            <template v-if="memSparkline.path">
              <div class="flex items-center justify-between text-[10px] font-mono text-slate-500 mb-0.5">
                <span>{{ memHistory.length }} pts{{ memTrendWindow ? ` (${memTrendWindow})` : '' }}</span>
                <span>Peak {{ formatPercent(memSparkline.max) }}</span>
              </div>
              <svg class="w-full h-8 overflow-visible" viewBox="0 0 240 44" preserveAspectRatio="none" aria-label="Memory usage trend sparkline">
                <defs>
                  <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#a855f7" stop-opacity="0.3" />
                    <stop offset="100%" stop-color="#a855f7" stop-opacity="0.0" />
                  </linearGradient>
                </defs>
                <path :d="memSparkline.area" fill="url(#memGrad)" />
                <path :d="memSparkline.path" fill="none" stroke="#a855f7" stroke-width="2" stroke-linecap="round" />
              </svg>
            </template>
            <div v-else class="h-full rounded-md border border-dashed border-slate-200 flex items-center justify-center text-[10px] font-mono text-slate-500">
              {{ !hasMemoryData && metrics ? 'Host memory unavailable' : updateInterval === 0 ? 'Trend paused — refresh to sample' : `Collecting trend (${memHistory.length}/2)…` }}
            </div>
          </div>
          <div
            class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Host memory utilization"
            :aria-valuenow="hasMemoryData ? Math.round(metrics?.host?.mem_percent || 0) : 0"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full transition-all duration-300 rounded-full"
              :class="getUsageBarClass(metrics?.host?.mem_percent || 0, 'mem')"
              :style="{ width: `${hasMemoryData ? Math.min(Math.max(metrics?.host?.mem_percent || 0, 0), 100) : 0}%` }"
            ></div>
          </div>
        </div>
      </div>

      <!-- 3. Host Storage Space -->
      <div class="cyber-card flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between text-slate-600">
            <span class="text-[11px] font-semibold uppercase tracking-wider">Storage Volume</span>
            <div class="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600">
              <HardDrive class="h-4 w-4" />
            </div>
          </div>

          <div class="mt-3 flex items-baseline justify-between gap-2">
            <div class="flex items-baseline gap-1.5 min-w-0">
              <span class="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                {{ hasDiskData ? formatBinaryBytes(metrics?.host?.disk_used) : '—' }}
              </span>
              <span v-if="hasDiskData" class="text-xs text-slate-500 font-mono truncate">
                / {{ formatBinaryBytes(metrics?.host?.disk_total) }}
              </span>
            </div>
            <span
              class="text-xs font-mono font-semibold px-2 py-0.5 rounded border shrink-0"
              :class="hasDiskData ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'"
            >
              {{ hasDiskData ? formatPercent(metrics?.host?.disk_percent) : 'N/A' }}
            </span>
          </div>

          <div class="mt-2 flex items-center justify-between text-[11px] font-mono text-slate-600">
            <span>Free Storage:</span>
            <span class="font-semibold" :class="hasDiskData ? 'text-slate-800' : 'text-slate-400'">
              {{ hasDiskData ? formatBinaryBytes(metrics?.host?.disk_free) : 'Unavailable' }}
            </span>
          </div>
          <div class="mt-1 text-[11px] font-mono text-slate-500">
            Data mount capacity
          </div>
        </div>

        <div class="mt-4 space-y-2 border-t border-slate-200/80 pt-3">
          <div class="flex items-center justify-between text-[11px] font-mono text-slate-500 h-12 items-end pb-1">
            <span>Mount: /app/data</span>
            <router-link to="/storage" class="text-indigo-600 hover:underline font-medium">Storage &rarr;</router-link>
          </div>
          <div
            class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label="Data volume storage utilization"
            :aria-valuenow="hasDiskData ? Math.round(metrics?.host?.disk_percent || 0) : 0"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full transition-all duration-300 rounded-full"
              :class="getUsageBarClass(metrics?.host?.disk_percent || 0, 'disk')"
              :style="{ width: `${hasDiskData ? Math.min(Math.max(metrics?.host?.disk_percent || 0, 0), 100) : 0}%` }"
            ></div>
          </div>
        </div>
      </div>

      <!-- 4. Fleet & Uptime -->
      <div class="cyber-card flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between text-slate-600">
            <span class="text-[11px] font-semibold uppercase tracking-wider">Fleet & System Uptime</span>
            <div class="p-1.5 rounded-lg bg-cyan-500/10 text-cyan-600">
              <Clock class="h-4 w-4" />
            </div>
          </div>

          <div class="mt-3 flex items-baseline justify-between gap-2">
            <div class="flex items-baseline gap-1.5">
              <span class="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                {{ dockerOffline ? '—' : (metrics?.host?.containers_running ?? 0) }}
              </span>
              <span class="text-xs text-slate-500 font-mono">
                / {{ dockerOffline ? '—' : (metrics?.host?.containers_total ?? 0) }} running
              </span>
            </div>
            <span class="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-cyan-50 text-cyan-700 border border-cyan-200 shrink-0">
              {{ dockerOffline ? 'Offline' : `${metrics?.host?.containers_stopped ?? 0} stopped` }}
            </span>
          </div>

          <div class="mt-2 flex items-center justify-between text-[11px] font-mono text-slate-600">
            <span>Host Uptime:</span>
            <span class="font-semibold text-slate-800">{{ formatUptime(metrics?.host?.uptime_seconds) }}</span>
          </div>
          <div class="mt-1 text-[11px] font-mono text-slate-500 truncate">
            <span v-if="fleetExtraCounts.restarting > 0" class="text-amber-700 font-medium">
              {{ fleetExtraCounts.restarting }} restarting
            </span>
            <span v-if="fleetExtraCounts.restarting > 0 && fleetExtraCounts.paused > 0"> · </span>
            <span v-if="fleetExtraCounts.paused > 0" class="text-amber-700">
              {{ fleetExtraCounts.paused }} paused
            </span>
            <span v-if="fleetExtraCounts.restarting === 0 && fleetExtraCounts.paused === 0">
              Cadence: {{ updateInterval > 0 ? `Every ${updateInterval / 1000}s` : 'Paused' }}
            </span>
          </div>
        </div>

        <div class="mt-4 border-t border-slate-200/80 pt-3">
          <div class="h-12 flex items-end justify-between pb-1 text-[11px] font-mono text-slate-600">
            <span>Sync: {{ lastUpdated ? lastUpdated.toLocaleTimeString() : '—' }}</span>
            <router-link to="/containers" class="text-indigo-600 hover:underline font-medium">Manage Fleet &rarr;</router-link>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              class="h-full bg-cyan-500 transition-all duration-300 rounded-full"
              :style="{
                width: `${
                  !dockerOffline && (metrics?.host?.containers_total || 0) > 0
                    ? Math.round(((metrics?.host?.containers_running || 0) / metrics!.host.containers_total) * 100)
                    : 0
                }%`,
              }"
            ></div>
          </div>
        </div>
      </div>
    </div>

    <!-- Container Resource Breakdown Section -->
    <div v-if="metrics || loading" class="cyber-card space-y-4">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
        <div class="flex items-center gap-2 flex-wrap">
          <Server class="h-4 w-4 text-indigo-600" />
          <h2 class="text-sm font-semibold text-slate-900">
            Per-Container Live Resource Breakdown
          </h2>
          <span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono font-medium">
            {{ filteredContainers.length }} / {{ metrics?.containers?.length || 0 }} containers
          </span>
        </div>

        <!-- Filter & Search Controls -->
        <div class="flex items-center gap-2 flex-wrap">
          <div class="relative w-full sm:w-52">
            <Search class="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Search name, image, stack…"
              aria-label="Search containers"
              class="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 font-mono"
            />
            <button
              v-if="searchQuery"
              @click="searchQuery = ''"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              aria-label="Clear search"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            v-if="availableStacks.length > 0"
            v-model="stackFilter"
            aria-label="Filter by stack"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-indigo-500 font-mono"
          >
            <option value="all">All Stacks</option>
            <option v-for="stk in availableStacks" :key="stk" :value="stk">
              {{ stk === 'docktun' ? 'DockTun Core' : stk }}
            </option>
            <option value="__standalone__">Standalone</option>
          </select>

          <select
            v-model="stateFilter"
            aria-label="Filter by container state"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-indigo-500 font-mono"
          >
            <option value="all">All States</option>
            <option value="running">Running</option>
            <option value="stopped">Not Running</option>
          </select>

          <select
            v-model="sortBy"
            aria-label="Sort containers"
            class="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-indigo-500 font-mono"
          >
            <option value="cpu_desc">CPU: High &rarr; Low</option>
            <option value="cpu_asc">CPU: Low &rarr; High</option>
            <option value="mem_desc">RAM: High &rarr; Low</option>
            <option value="mem_asc">RAM: Low &rarr; High</option>
            <option value="pids">PIDs: High &rarr; Low</option>
            <option value="name">Name: A &rarr; Z</option>
            <option value="name_desc">Name: Z &rarr; A</option>
          </select>

          <button
            v-if="hasActiveFilters"
            @click="resetFilters"
            class="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium transition"
          >
            Clear Filters
          </button>
        </div>
      </div>

      <!-- Loading skeleton -->
      <div v-if="loading && !metrics" class="py-12 text-center text-slate-500 text-xs font-mono">
        <RotateCcw class="h-6 w-6 animate-spin mx-auto text-indigo-500 mb-2" />
        Collecting live metrics from Docker engine…
      </div>

      <!-- Docker Daemon Offline Empty State -->
      <div v-else-if="dockerOffline" class="py-10 text-center space-y-2">
        <WifiOff class="h-6 w-6 mx-auto text-amber-500" />
        <p class="text-sm font-medium text-slate-800">Docker container telemetry is currently unavailable</p>
        <p class="text-xs text-slate-500 max-w-md mx-auto">
          {{ metrics?.docker_error || 'Check that the Docker socket is mounted and the daemon is running.' }}
        </p>
      </div>

      <!-- Host has 0 containers -->
      <div v-else-if="(metrics?.containers?.length || 0) === 0" class="py-10 text-center space-y-3">
        <p class="text-sm font-medium text-slate-700">No Docker containers found on this host</p>
        <p class="text-xs text-slate-500">Launch a container or deploy a stack to monitor per-container resource usage.</p>
        <router-link to="/containers?launch=true" class="cyber-btn inline-flex items-center gap-1.5">
          <Plus class="h-3.5 w-3.5" />
          Create Container
        </router-link>
      </div>

      <!-- Filter mismatch empty state -->
      <div v-else-if="filteredContainers.length === 0" class="py-10 text-center space-y-2.5">
        <p class="text-xs text-slate-600 font-mono">No containers matched your current filters.</p>
        <button
          @click="resetFilters"
          class="cyber-btn-secondary text-xs"
        >
          Reset Filters
        </button>
      </div>

      <template v-else>
        <!-- Mobile / Small Screen Card List -->
        <div class="md:hidden space-y-3">
          <div
            v-for="c in filteredContainers"
            :key="`mob-${c.id || c.name}`"
            :id="`metric-container-mobile-${c.name}`"
            class="rounded-xl border p-3.5 space-y-3 transition"
            :class="targetedContainer === c.name ? 'border-indigo-400 bg-indigo-50/60 ring-2 ring-indigo-500/40' : 'border-slate-200 bg-slate-50/40'"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="h-2 w-2 rounded-full shrink-0" :class="getContainerStateTone(c).dotClass"></span>
                  <span class="font-semibold text-sm text-slate-900 font-mono truncate">{{ c.name }}</span>
                </div>
                <div class="flex items-center gap-1.5 mt-1 flex-wrap text-[10px] text-slate-500">
                  <span
                    class="inline-block px-1.5 py-0.5 rounded border font-mono uppercase font-medium"
                    :class="getContainerStateTone(c).badgeClass"
                  >
                    {{ getContainerStateTone(c).label }}
                  </span>
                  <span
                    v-if="c.project"
                    class="px-1.5 py-0.5 rounded font-mono bg-purple-50 text-purple-700 border border-purple-200"
                  >
                    {{ c.project }}
                  </span>
                  <span class="truncate max-w-[180px]" :title="c.image">{{ c.image }}</span>
                </div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <router-link
                  :to="`/containers?name=${encodeURIComponent(c.name)}`"
                  class="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-100/70"
                  :title="`Inspect ${c.name}`"
                >
                  <ExternalLink class="h-3.5 w-3.5" />
                </router-link>
                <router-link
                  :to="`/logs?container=${encodeURIComponent(c.name)}`"
                  class="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200/70"
                  :title="`Logs for ${c.name}`"
                >
                  <FileText class="h-3.5 w-3.5" />
                </router-link>
              </div>
            </div>

            <div v-if="isContainerRunning(c)" class="grid grid-cols-2 gap-3 text-xs font-mono">
              <div>
                <div class="flex items-center justify-between mb-1">
                  <span class="text-[10px] text-slate-500 uppercase">CPU</span>
                  <span class="font-bold tabular-nums" :class="getUsageTextClass(c.cpu_num || 0, 'cpu')">
                    {{ c.cpu_percent || '—' }}
                  </span>
                </div>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="getUsageBarClass(c.cpu_num || 0, 'cpu')"
                    :style="{ width: `${Math.min(Math.max(c.cpu_num || 0, 0), 100)}%` }"
                  ></div>
                </div>
              </div>

              <div>
                <div class="flex items-center justify-between mb-1">
                  <span class="text-[10px] text-slate-500 uppercase">RAM</span>
                  <span class="font-bold tabular-nums text-slate-800">{{ c.mem_usage || '—' }}</span>
                </div>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="getUsageBarClass(c.mem_percent || 0, 'mem')"
                    :style="{ width: `${Math.min(Math.max(c.mem_percent || 0, 0), 100)}%` }"
                  ></div>
                </div>
              </div>

              <div class="text-[11px] text-slate-600 truncate">
                <span class="text-slate-400">Net:</span> {{ c.net_io || '—' }}
              </div>
              <div class="text-[11px] text-slate-600 truncate">
                <span class="text-slate-400">PIDs:</span> {{ c.pids || '—' }}
              </div>
            </div>
            <div v-else class="text-[11px] font-mono text-slate-500">
              {{ c.status || 'Container not running' }}
            </div>
          </div>
        </div>

        <!-- Containers Table (Desktop & Tablet) -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-left text-xs border-collapse">
            <thead>
              <tr class="border-b border-slate-200/80 text-slate-500 font-semibold uppercase tracking-wider text-[10px]">
                <th class="py-2.5 px-3">
                  <button
                    @click="toggleHeaderSort('name')"
                    class="inline-flex items-center gap-1 hover:text-slate-900 uppercase tracking-wider"
                  >
                    <span>Container</span>
                    <ArrowUp v-if="sortBy === 'name'" class="h-3 w-3 text-indigo-600" />
                    <ArrowDown v-else-if="sortBy === 'name_desc'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUpDown v-else class="h-3 w-3 opacity-40" />
                  </button>
                </th>
                <th class="py-2.5 px-3">State</th>
                <th class="py-2.5 px-3 min-w-[140px]">
                  <button
                    @click="toggleHeaderSort('cpu')"
                    class="inline-flex items-center gap-1 hover:text-slate-900 uppercase tracking-wider"
                    title="100% = 1 vCPU core"
                  >
                    <span>CPU (1c=100%)</span>
                    <ArrowDown v-if="sortBy === 'cpu_desc'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUp v-else-if="sortBy === 'cpu_asc'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUpDown v-else class="h-3 w-3 opacity-40" />
                  </button>
                </th>
                <th class="py-2.5 px-3 min-w-[165px]">
                  <button
                    @click="toggleHeaderSort('mem')"
                    class="inline-flex items-center gap-1 hover:text-slate-900 uppercase tracking-wider"
                  >
                    <span>Memory</span>
                    <ArrowDown v-if="sortBy === 'mem_desc'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUp v-else-if="sortBy === 'mem_asc'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUpDown v-else class="h-3 w-3 opacity-40" />
                  </button>
                </th>
                <th class="py-2.5 px-3" title="Cumulative RX / TX since container start">Net I/O (Cumul.)</th>
                <th class="py-2.5 px-3" title="Cumulative Read / Write since container start">Block I/O (Cumul.)</th>
                <th class="py-2.5 px-3">
                  <button
                    @click="toggleHeaderSort('pids')"
                    class="inline-flex items-center gap-1 hover:text-slate-900 uppercase tracking-wider"
                  >
                    <span>PIDs</span>
                    <ArrowDown v-if="sortBy === 'pids'" class="h-3 w-3 text-indigo-600" />
                    <ArrowUpDown v-else class="h-3 w-3 opacity-40" />
                  </button>
                </th>
                <th class="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr
                v-for="c in filteredContainers"
                :key="c.id || c.name"
                :id="`metric-container-${c.name}`"
                :class="[
                  targetedContainer === c.name
                    ? 'bg-indigo-50/70 ring-2 ring-indigo-500/80 rounded-lg'
                    : 'hover:bg-slate-50/80 transition',
                ]"
              >
                <!-- Container Name & Stack -->
                <td class="py-3 px-3">
                  <div class="flex items-center gap-2">
                    <div
                      class="h-2 w-2 rounded-full shrink-0"
                      :class="getContainerStateTone(c).dotClass"
                    ></div>
                    <div class="min-w-0 max-w-[220px]">
                      <div class="font-semibold text-slate-900 truncate font-mono" :title="c.name">
                        {{ c.name }}
                      </div>
                      <div class="flex items-center gap-1.5 text-[10px] text-slate-500 truncate mt-0.5">
                        <span
                          v-if="c.project"
                          class="px-1.5 py-0.5 rounded font-mono text-[9px] bg-purple-50 text-purple-700 border border-purple-200 shrink-0"
                        >
                          {{ c.project }}
                        </span>
                        <span class="truncate" :title="c.image">{{ c.image }}</span>
                      </div>
                    </div>
                  </div>
                </td>

                <!-- State & Status -->
                <td class="py-3 px-3 font-mono text-[11px]">
                  <span
                    class="inline-block px-1.5 py-0.5 rounded border text-[10px] font-medium uppercase"
                    :class="getContainerStateTone(c).badgeClass"
                  >
                    {{ getContainerStateTone(c).label }}
                  </span>
                  <div class="text-[10px] text-slate-500 mt-0.5 truncate max-w-[130px]" :title="c.status">
                    {{ c.status }}
                  </div>
                </td>

                <!-- CPU Usage Gauge -->
                <td class="py-3 px-3 font-mono">
                  <template v-if="isContainerRunning(c)">
                    <div class="flex items-center justify-between text-xs mb-1">
                      <span class="font-bold tabular-nums" :class="getUsageTextClass(c.cpu_num || 0, 'cpu')">
                        {{ c.cpu_percent || '—' }}
                      </span>
                      <span v-if="(c.cpu_num || 0) > 100" class="text-[10px] text-slate-500">
                        {{ ((c.cpu_num || 0) / 100).toFixed(2) }}c
                      </span>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        class="h-full transition-all duration-300 rounded-full"
                        :class="getUsageBarClass(c.cpu_num || 0, 'cpu')"
                        :style="{ width: `${Math.min(Math.max(c.cpu_num || 0, 0), 100)}%` }"
                      ></div>
                    </div>
                  </template>
                  <span v-else class="text-slate-400 text-xs">—</span>
                </td>

                <!-- RAM Usage Gauge -->
                <td class="py-3 px-3 font-mono">
                  <template v-if="isContainerRunning(c)">
                    <div class="flex items-center justify-between text-xs mb-1">
                      <span class="font-bold text-slate-800 tabular-nums">
                        {{ c.mem_usage || '—' }}
                      </span>
                      <span v-if="c.mem_limit_bytes > 0" class="text-[10px] tabular-nums" :class="getUsageTextClass(c.mem_percent || 0, 'mem')">
                        {{ formatPercent(c.mem_percent) }}
                      </span>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 mb-0.5">
                      <div
                        class="h-full transition-all duration-300 rounded-full"
                        :class="getUsageBarClass(c.mem_percent || 0, 'mem')"
                        :style="{ width: `${Math.min(Math.max(c.mem_percent || 0, 0), 100)}%` }"
                      ></div>
                    </div>
                    <div class="text-[10px] text-slate-500 truncate">
                      Limit: {{ c.mem_limit || '—' }}
                    </div>
                  </template>
                  <span v-else class="text-slate-400 text-xs">—</span>
                </td>

                <!-- Network I/O -->
                <td class="py-3 px-3 font-mono text-[11px] text-slate-700 tabular-nums">
                  <div v-if="isContainerRunning(c) && c.net_io" class="truncate max-w-[140px]" :title="`Cumulative Net I/O (RX / TX): ${c.net_io}`">
                    {{ c.net_io }}
                  </div>
                  <div v-else class="text-slate-400">—</div>
                </td>

                <!-- Block I/O -->
                <td class="py-3 px-3 font-mono text-[11px] text-slate-700 tabular-nums">
                  <div v-if="isContainerRunning(c) && c.block_io" class="truncate max-w-[130px]" :title="`Cumulative Block I/O (Read / Write): ${c.block_io}`">
                    {{ c.block_io }}
                  </div>
                  <div v-else class="text-slate-400">—</div>
                </td>

                <!-- PIDs -->
                <td class="py-3 px-3 font-mono text-[11px] text-slate-800 font-semibold tabular-nums">
                  {{ isContainerRunning(c) && c.pids > 0 ? c.pids : '—' }}
                </td>

                <!-- Quick Deep-Links -->
                <td class="py-3 px-3 text-right">
                  <div class="flex items-center justify-end gap-1.5">
                    <router-link
                      :to="`/containers?name=${encodeURIComponent(c.name)}`"
                      class="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition"
                      :title="`Inspect container ${c.name} in Containers view`"
                    >
                      <ExternalLink class="h-3.5 w-3.5" />
                    </router-link>
                    <router-link
                      :to="`/logs?container=${encodeURIComponent(c.name)}`"
                      class="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 border border-transparent hover:border-slate-200 transition"
                      :title="`View logs for container ${c.name}`"
                    >
                      <FileText class="h-3.5 w-3.5" />
                    </router-link>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="text-[11px] font-mono text-slate-500 border-t border-slate-100 pt-2.5">
          Per-container CPU uses Docker scaling (100% = 1 vCPU core). Net I/O and Block I/O report cumulative counters since container start, not transfer rates.
        </p>
      </template>
    </div>

    <!-- Cloudflare Edge Tunnel Metrics Section -->
    <div v-if="metrics" class="cyber-card p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-wrap">
          <Globe class="h-4 w-4 text-orange-500" />
          <h3 class="text-xs font-semibold text-slate-900">Cloudflare Tunnel Edge Telemetry</h3>
          <span
            v-if="tunnelState === 'connected'"
            class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
          >
            Connected
          </span>
          <span
            v-else-if="tunnelState === 'unreachable'"
            class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200"
          >
            Metrics Unreachable
          </span>
          <span
            v-else
            class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200"
          >
            Inactive
          </span>
        </div>
        <router-link to="/access?tab=cloudflare" class="text-xs text-indigo-600 hover:underline font-medium">
          {{ tunnelState === 'connected' ? 'Manage Ingress &rarr;' : 'Configure Tunnel &rarr;' }}
        </router-link>
      </div>

      <template v-if="tunnelState === 'connected'">
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-[10px] text-slate-500 uppercase tracking-wider block">Total Requests</span>
            <span class="text-base font-bold text-slate-900 tabular-nums">
              {{ (metrics.total_requests ?? 0).toLocaleString() }}
            </span>
          </div>
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-[10px] text-slate-500 uppercase tracking-wider block">Active Streams</span>
            <span class="text-base font-bold text-indigo-600 tabular-nums">
              {{ metrics.active_connections ?? 0 }}
            </span>
          </div>
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-[10px] text-slate-500 uppercase tracking-wider block">HA Connections</span>
            <span class="text-base font-bold text-emerald-600 tabular-nums">
              {{ metrics.ha_connections ?? 0 }}
            </span>
          </div>
          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="text-[10px] text-slate-500 uppercase tracking-wider block">Edge Colos</span>
            <div class="mt-0.5 flex items-center gap-1 flex-wrap">
              <span
                v-for="colo in metrics.colo_locations || []"
                :key="colo"
                class="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[11px] font-bold text-slate-800"
              >
                {{ colo }}
              </span>
              <span v-if="!metrics.colo_locations?.length" class="text-sm font-bold text-slate-500">
                0 locations
              </span>
            </div>
          </div>
        </div>

        <div v-if="responseCodeEntries.length > 0" class="flex items-center gap-2 flex-wrap pt-1 text-[11px] font-mono">
          <span class="text-slate-500 uppercase text-[10px] tracking-wider">HTTP Responses:</span>
          <span
            v-for="entry in responseCodeEntries"
            :key="entry.code"
            class="px-2 py-0.5 rounded border font-semibold tabular-nums"
            :class="entry.badgeClass"
          >
            {{ entry.code }}: {{ entry.count.toLocaleString() }}
          </span>
        </div>
      </template>

      <p v-else-if="tunnelState === 'unreachable'" class="text-xs text-amber-800 font-mono">
        The cloudflared container is running, but its Prometheus metrics endpoint did not respond.
      </p>

      <p v-else class="text-xs text-slate-500">
        Optional Cloudflare Tunnel is not running. Edge request counts, HA connections, and PoP locations appear here when active.
      </p>
    </div>
  </div>
</template>
