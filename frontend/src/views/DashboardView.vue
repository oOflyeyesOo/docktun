<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUpCircle,
  Box,
  CheckCircle2,
  Clock,
  Cpu,
  Globe,
  HardDrive,
  Layers,
  MemoryStick,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Server,
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { applicationContainers } from '../lib/managed-services.mjs'
import { summarizeInventory, summarizeUsage, formatBytes, formatUptime } from '../lib/overview-stats.mjs'
import { createAsyncScope } from '../lib/async-lifecycle.mjs'
import {
  cleanContainerName,
  pluralize,
  resolveEngineCpus,
  progressBarToneClass,
  toneBadgeClasses,
  formatCloudflareCard,
  formatWireguardCard,
  classifyAttentionContainer,
  parseAuditTimestamp,
  formatRelativeTime,
  formatAuditAction,
  auditActionTone,
  auditEventText,
} from '../lib/dashboard-overview.mjs'

const { apiFetch } = useApi()

const containers = ref<any[] | null>(null)
const managedServices = ref<any[]>([])
const metrics = ref<any>(null)
const status = ref<any>(null)
const events = ref<any[]>([])
const auditLoaded = ref(false)
const loading = ref(true)
const autoRefresh = ref(true)
const error = ref('')
const metricsError = ref('')
const statusError = ref('')
const auditError = ref('')
const lastUpdated = ref<Date | null>(null)
const attentionPanel = ref<HTMLElement | null>(null)

const appContainers = computed(() => applicationContainers(containers.value || [], managedServices.value))
const stats = computed(() => ({
  ...summarizeInventory(appContainers.value),
  tailscaleProxiesRunning: summarizeInventory(containers.value || []).tailscaleProxiesRunning,
}))

const engine = computed(() => (!statusError.value ? status.value?.docker_system : null))
const effectiveCpus = computed(() => resolveEngineCpus(engine.value, metrics.value))
const usage = computed(() => summarizeUsage(metrics.value, effectiveCpus.value))

const percent = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`)

const inventoryLoading = computed(() => !containers.value && loading.value && !error.value)
const metricsLoading = computed(() => !metrics.value && loading.value && !metricsError.value)
const auditLoading = computed(() => !auditLoaded.value && loading.value && !auditError.value)

const inventoryCards = computed(() => [
  {
    label: 'Total containers',
    value: stats.value.total,
    filter: 'all',
    icon: Box,
    hint: stats.value.total ? 'Application workloads' : 'None created',
    tone: 'slate',
  },
  {
    label: 'Running',
    value: stats.value.running,
    filter: 'running',
    icon: Activity,
    hint: stats.value.total ? `${Math.round((stats.value.running / stats.value.total) * 100)}% active` : 'No active apps',
    tone: stats.value.running > 0 ? 'emerald' : 'slate',
  },
  {
    label: 'Not running',
    value: stats.value.stopped,
    filter: 'stopped',
    icon: Server,
    hint: stats.value.attention.length ? `${pluralize(stats.value.attention.length, 'issue')}` : 'Stopped or exited',
    tone: stats.value.attention.length > 0 ? 'amber' : 'slate',
  },
  {
    label: 'Updates available',
    value: stats.value.updates,
    filter: 'updates',
    icon: ArrowUpCircle,
    hint: stats.value.updates > 0 ? 'Image updates ready' : 'All checked up to date',
    tone: stats.value.updates > 0 ? 'indigo' : 'slate',
  },
  {
    label: 'Compose stacks',
    value: stats.value.stacks,
    filter: 'all',
    icon: Layers,
    hint: stats.value.stacks ? pluralize(stats.value.stacks, 'project') : 'No active stacks',
    tone: 'slate',
  },
  {
    label: 'Exposure configured',
    value: stats.value.exposed,
    filter: 'exposed',
    icon: Globe,
    hint: stats.value.exposed ? 'Public or VPN routed' : 'Internal network only',
    tone: stats.value.exposed > 0 ? 'indigo' : 'slate',
  },
])

const resourceCards = computed(() => {
  const host = metrics.value?.host
  const cpuDetail = metricsLoading.value
    ? 'Loading CPU usage…'
    : usage.value.sampled
      ? `${usage.value.sampled}/${usage.value.running} running sampled${effectiveCpus.value ? ` · ${effectiveCpus.value} CPUs` : ''}`
      : 'Waiting for container usage samples'
  const memDetail = metricsLoading.value
    ? 'Loading memory metrics…'
    : usage.value.memoryPercent !== null
      ? `${formatBytes(host?.mem_used)} / ${formatBytes(host?.mem_total)}`
      : 'Memory data unavailable'
  const diskDetail = metricsLoading.value
    ? 'Loading filesystem metrics…'
    : usage.value.diskPercent !== null
      ? `${formatBytes(host?.disk_free)} free / ${formatBytes(host?.disk_total)}`
      : 'Filesystem data unavailable'
  const uptimeDetail = metricsLoading.value
    ? 'Loading host uptime…'
    : host?.load_avg
      ? `Load avg ${host.load_avg.map((v: number) => v.toFixed(2)).join(' / ')}`
      : 'Uptime data unavailable'

  return [
    {
      label: 'Container CPU',
      icon: Cpu,
      to: '/metrics',
      value: metricsLoading.value
        ? '…'
        : usage.value.cpuPercent !== null
          ? percent(usage.value.cpuPercent)
          : usage.value.cpuCores !== null
            ? `${usage.value.cpuCores.toFixed(2)} cores`
            : '—',
      progress: usage.value.cpuPercent,
      detail: cpuDetail,
    },
    {
      label: 'Host memory',
      icon: MemoryStick,
      to: '/metrics',
      value: metricsLoading.value ? '…' : percent(usage.value.memoryPercent),
      progress: usage.value.memoryPercent,
      detail: memDetail,
    },
    {
      label: 'Data filesystem',
      icon: HardDrive,
      to: '/storage',
      value: metricsLoading.value ? '…' : percent(usage.value.diskPercent),
      progress: usage.value.diskPercent,
      detail: diskDetail,
    },
    {
      label: 'Host uptime',
      icon: Clock,
      to: '/metrics',
      value: metricsLoading.value ? '…' : formatUptime(host?.uptime_seconds),
      progress: null,
      detail: uptimeDetail,
    },
  ]
})

const cloudflareCard = computed(() => formatCloudflareCard(status.value, statusError.value, loading.value))
const wireguardCard = computed(() => formatWireguardCard(containers.value, error.value, loading.value))

const asyncScope = createAsyncScope()
let pending = false
let timer: ReturnType<typeof setInterval> | null = null

async function refresh() {
  if (pending) return
  pending = true
  loading.value = true
  const isCurrent = asyncScope.begin()
  try {
    const [servicesRes, inventory, resource, service, audit] = await Promise.allSettled([
      apiFetch<any>('/api/services'),
      apiFetch<any[]>('/api/docker/containers'),
      apiFetch<any>('/api/metrics'),
      apiFetch<any>('/api/status'),
      apiFetch<{ entries: any[] }>('/api/audit?limit=6'),
    ])
    if (!isCurrent()) return

    if (servicesRes.status === 'fulfilled') {
      managedServices.value = servicesRes.value?.services || []
    }
    if (inventory.status === 'fulfilled') {
      containers.value = Array.isArray(inventory.value) ? inventory.value : []
      error.value = ''
    } else {
      error.value = inventory.reason?.message || 'Unable to load Docker containers.'
    }
    if (resource.status === 'fulfilled') {
      metrics.value = resource.value
      metricsError.value = ''
    } else {
      metricsError.value = resource.reason?.message || 'Unable to load resource usage.'
    }
    if (service.status === 'fulfilled') {
      status.value = service.value
      statusError.value = ''
    } else {
      statusError.value = service.reason?.message || 'Unable to read Docker and connector status.'
    }
    if (audit.status === 'fulfilled') {
      events.value = audit.value?.entries || []
      auditError.value = ''
      auditLoaded.value = true
    } else {
      auditError.value = 'Recent activity could not be refreshed.'
      auditLoaded.value = true
    }
    if (inventory.status === 'fulfilled' && resource.status === 'fulfilled') {
      lastUpdated.value = new Date()
    }
  } finally {
    if (isCurrent()) {
      loading.value = false
    }
    pending = false
  }
}

function toggleAutoRefresh() {
  autoRefresh.value = !autoRefresh.value
  if (autoRefresh.value) {
    refresh()
  }
}

function scrollToAttention() {
  attentionPanel.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function eventTime(value: string) {
  const date = parseAuditTimestamp(value)
  return date ? date.toLocaleString() : ''
}

function containerLogsRoute(container: any) {
  const target = container?.id || cleanContainerName(container?.name)
  return { path: '/logs', query: { container: target } }
}

function containerInspectRoute(container: any) {
  return { path: '/containers', query: { name: cleanContainerName(container?.name) } }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && autoRefresh.value) {
    refresh()
  }
}

onMounted(() => {
  refresh()
  timer = setInterval(() => {
    if (autoRefresh.value && document.visibilityState === 'visible') {
      refresh()
    }
  }, 15000)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onUnmounted(() => {
  asyncScope.dispose()
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <div class="space-y-6">
    <!-- Header & Quick Actions -->
    <header class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0 space-y-1.5">
        <p class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">Infrastructure overview</p>
        <div class="flex flex-wrap items-center gap-2.5">
          <h1 class="text-2xl font-bold tracking-tight text-slate-900">Docker overview</h1>
          <button
            v-if="stats.attention.length"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
            @click="scrollToAttention"
          >
            <AlertCircle class="h-3.5 w-3.5 text-amber-700" />
            <span>{{ pluralize(stats.attention.length, 'container needs attention', 'containers need attention') }}</span>
          </button>
          <span
            v-else-if="containers && !error && stats.total > 0"
            class="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
          >
            <CheckCircle2 class="h-3.5 w-3.5 text-emerald-600" />
            <span>{{ stats.running }}/{{ stats.total }} healthy</span>
          </span>
          <span
            v-else-if="containers && !error"
            class="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700"
          >
            No workloads yet
          </span>
        </div>
        <p class="text-sm text-slate-600">Container health, host capacity, and exposure status at a glance.</p>
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span class="inline-flex items-center gap-1.5">
            <span
              class="h-1.5 w-1.5 rounded-full"
              :class="autoRefresh ? 'bg-emerald-500' : 'bg-slate-400'"
            ></span>
            {{ autoRefresh ? 'Auto-refresh every 15s' : 'Auto-refresh paused' }}
          </span>
          <span v-if="lastUpdated">· Updated {{ lastUpdated.toLocaleTimeString() }}</span>
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          class="cyber-btn-secondary gap-1.5"
          :aria-pressed="!autoRefresh"
          :title="autoRefresh ? 'Pause 15s auto-refresh' : 'Resume 15s auto-refresh'"
          @click="toggleAutoRefresh"
        >
          <Pause v-if="autoRefresh" class="h-3.5 w-3.5" />
          <Play v-else class="h-3.5 w-3.5" />
          <span>{{ autoRefresh ? 'Pause' : 'Resume' }}</span>
        </button>
        <button
          type="button"
          class="cyber-btn-secondary gap-1.5"
          :disabled="loading"
          aria-label="Refresh overview"
          @click="refresh"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
          <span>Refresh</span>
        </button>
        <router-link to="/containers?launch=true" class="cyber-btn gap-1.5">
          <Plus class="h-4 w-4" />
          <span>Create container</span>
        </router-link>
      </div>
    </header>

    <!-- Primary Inventory Error Banner -->
    <div
      v-if="error"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      <div class="flex items-center gap-2 min-w-0">
        <AlertCircle class="h-4 w-4 shrink-0 text-red-600" />
        <span>{{ error }} {{ containers ? 'Previous inventory is shown.' : 'Inventory is unavailable.' }}</span>
      </div>
      <button type="button" class="cyber-btn-sm border-red-300 bg-white text-red-800 hover:bg-red-100" :disabled="loading" @click="refresh">
        Retry
      </button>
    </div>

    <!-- 1. Inventory KPI Strip -->
    <section aria-label="Container inventory summary">
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <router-link
          v-for="item in inventoryCards"
          :key="item.label"
          :to="{ path: '/containers', query: { filter: item.filter } }"
          class="cyber-card group flex flex-col justify-between !p-4 hover:border-indigo-300 hover:shadow-md"
          :class="item.tone === 'amber' ? 'border-amber-200 bg-amber-50/30' : item.tone === 'indigo' && item.filter === 'updates' ? 'border-indigo-200 bg-indigo-50/30' : ''"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-slate-600">{{ item.label }}</span>
            <component
              :is="item.icon"
              class="h-4 w-4 shrink-0 transition-colors"
              :class="item.tone === 'emerald' ? 'text-emerald-600' : item.tone === 'amber' ? 'text-amber-700' : item.tone === 'indigo' ? 'text-indigo-600' : 'text-slate-500 group-hover:text-indigo-600'"
            />
          </div>
          <div v-if="inventoryLoading" class="mt-2.5 h-7 w-12 animate-pulse rounded bg-slate-200"></div>
          <p v-else class="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
            {{ containers ? item.value : '—' }}
          </p>
          <p class="mt-1 flex items-center justify-between gap-1 text-[11px] text-slate-500">
            <span class="truncate">{{ inventoryLoading ? 'Loading…' : item.hint }}</span>
            <ArrowRight class="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 text-indigo-600" />
          </p>
        </router-link>
      </div>
    </section>

    <!-- 2. Health & Attention Section (Elevated for clear status hierarchy) -->
    <section
      id="needs-attention"
      ref="attentionPanel"
      aria-label="Container health and attention"
      class="cyber-card space-y-3"
      :class="stats.attention.length ? 'border-amber-300 bg-amber-50/30' : ''"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <h2 class="font-semibold text-slate-900">Needs attention</h2>
          <span
            v-if="containers"
            class="rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums"
            :class="stats.attention.length ? 'border-amber-300 bg-amber-100 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'"
          >
            {{ stats.attention.length }}
          </span>
        </div>
        <router-link to="/containers" class="text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
          All containers →
        </router-link>
      </div>

      <div v-if="inventoryLoading" class="space-y-2">
        <div class="h-10 animate-pulse rounded-lg bg-slate-100"></div>
      </div>
      <p v-else-if="error && !containers" class="text-sm text-slate-600">
        Refresh to inspect container health.
      </p>
      <div
        v-else-if="!stats.attention.length"
        class="flex flex-col gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="flex items-center gap-2.5 text-sm text-slate-700">
          <CheckCircle2 v-if="stats.total" class="h-4 w-4 shrink-0 text-emerald-600" />
          <Box v-else class="h-4 w-4 shrink-0 text-slate-500" />
          <span>
            {{ stats.total ? 'No restarting, dead, or unhealthy containers reported.' : 'No application containers found yet. Create a container or deploy a Compose stack to get started.' }}
          </span>
        </div>
        <div v-if="!stats.total" class="flex flex-wrap gap-2 shrink-0">
          <router-link to="/containers?launch=true" class="cyber-btn-sm bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700">
            Create container
          </router-link>
          <router-link to="/settings?tab=stacks" class="cyber-btn-sm">
            Compose stacks
          </router-link>
        </div>
      </div>

      <div v-if="stats.attention.length" class="space-y-2">
        <div
          v-for="container in stats.attention.slice(0, 6)"
          :key="container.id || container.name"
          class="flex flex-col gap-2.5 rounded-lg border border-amber-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="min-w-0 flex flex-wrap items-center gap-2">
            <AlertCircle class="h-4 w-4 shrink-0 text-amber-700" />
            <router-link
              :to="containerInspectRoute(container)"
              class="truncate font-semibold text-sm text-slate-900 hover:text-indigo-700 hover:underline"
            >
              {{ cleanContainerName(container.name) }}
            </router-link>
            <span
              class="rounded-full border px-2 py-0.5 text-[11px] font-medium"
              :class="toneBadgeClasses(classifyAttentionContainer(container).tone)"
            >
              {{ classifyAttentionContainer(container).label }}
            </span>
            <span class="text-xs text-slate-600 break-words">{{ container.status || container.state }}</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <router-link :to="containerLogsRoute(container)" class="cyber-btn-sm gap-1">
              <ScrollText class="h-3.5 w-3.5" />
              <span>Logs</span>
            </router-link>
            <router-link :to="containerInspectRoute(container)" class="cyber-btn-sm">
              Inspect →
            </router-link>
          </div>
        </div>
      </div>

      <p v-if="stats.paused" class="text-xs text-slate-600">
        {{ pluralize(stats.paused, 'paused container') }}; paused and restarting states are included in the not-running count.
      </p>
      <p v-if="stats.attention.length > 6" class="text-xs text-slate-600">
        {{ pluralize(stats.attention.length - 6, 'more container needs', 'more containers need') }} attention.
        <router-link to="/containers" class="font-medium text-indigo-700 hover:underline">Open container list</router-link> to review all.
      </p>
    </section>

    <!-- 3. System Resources & Docker Engine -->
    <section class="space-y-3" aria-label="System resource usage">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold text-slate-900">Resources</h2>
        <router-link to="/metrics" class="text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
          Detailed metrics →
        </router-link>
      </div>

      <div
        v-if="metricsError"
        role="status"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
      >
        <span>{{ metricsError }} {{ metrics ? 'Previous samples are shown.' : 'No resource samples are available.' }}</span>
        <button type="button" class="font-semibold text-amber-900 underline hover:no-underline" :disabled="loading" @click="refresh">
          Retry
        </button>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <router-link
          v-for="card in resourceCards"
          :key="card.label"
          :to="card.to"
          class="cyber-card group block space-y-3 hover:border-indigo-300 hover:shadow-md"
        >
          <div class="flex items-center justify-between text-sm font-medium text-slate-600">
            <span>{{ card.label }}</span>
            <component :is="card.icon" class="h-4 w-4 text-indigo-600 transition-transform group-hover:scale-105" />
          </div>
          <div v-if="metricsLoading" class="h-8 w-20 animate-pulse rounded bg-slate-200"></div>
          <p v-else class="text-2xl font-semibold tabular-nums text-slate-900">{{ card.value }}</p>
          <div
            v-if="card.progress !== null"
            role="progressbar"
            :aria-label="card.label"
            :aria-valuenow="Math.round(Math.min(100, Math.max(0, card.progress)))"
            aria-valuemin="0"
            aria-valuemax="100"
            class="h-1.5 overflow-hidden rounded-full bg-slate-100"
          >
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="progressBarToneClass(card.progress)"
              :style="{ width: `${Math.min(100, Math.max(0, card.progress))}%` }"
            ></div>
          </div>
          <p class="text-xs text-slate-600">{{ card.detail }}</p>
        </router-link>
      </div>

      <p class="text-xs text-slate-500">
        CPU covers containers, excluding other host processes. Memory and uptime describe the Linux host or Docker VM; disk capacity covers the filesystem serving DockTun’s data.
      </p>

      <!-- Docker Engine Info Bar -->
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span class="inline-flex items-center gap-2 font-medium" :class="engine?.server_version ? 'text-emerald-800' : 'text-slate-600'">
            <span
              class="h-2 w-2 rounded-full"
              :class="engine?.server_version ? 'bg-emerald-500' : loading ? 'bg-slate-400 animate-pulse' : 'bg-amber-500'"
            ></span>
            Docker {{ engine?.server_version || (loading ? 'loading…' : 'unavailable') }}
          </span>
          <span v-if="engine?.operating_system">{{ engine.operating_system }}</span>
          <span v-if="engine?.architecture">{{ engine.architecture }}</span>
          <span v-if="engine?.cpus">{{ pluralize(engine.cpus, 'CPU') }}</span>
          <span v-if="engine?.server_version">{{ pluralize(engine.images_count ?? 0, 'image') }}</span>
        </div>
        <router-link to="/storage?tab=images" class="font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
          Storage & images →
        </router-link>
      </div>
      <p v-if="statusError" class="text-xs text-amber-800">{{ statusError }}</p>
    </section>

    <!-- 4. Busiest Containers & Exposure Overview -->
    <div class="grid items-start gap-6 xl:grid-cols-2">
      <!-- Busiest Containers -->
      <section class="cyber-card space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-semibold text-slate-900">Busiest containers</h2>
          <router-link to="/metrics" class="text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
            All usage →
          </router-link>
        </div>

        <p v-if="metricsError" class="text-xs text-amber-800">Usage could not be refreshed.</p>

        <div v-if="metricsLoading" class="space-y-2.5">
          <div v-for="n in 3" :key="n" class="h-10 animate-pulse rounded-lg bg-slate-100"></div>
        </div>
        <div v-else-if="!usage.busiest.length" class="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 text-sm text-slate-600">
          {{ containers && !stats.running ? 'No running containers right now.' : 'Waiting for CPU samples from running containers.' }}
        </div>
        <template v-else>
          <!-- Mobile Stacked Rows -->
          <div class="space-y-2.5 sm:hidden">
            <div
              v-for="container in usage.busiest"
              :key="container.id || container.name"
              class="rounded-lg border border-slate-200 p-3 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <router-link
                  :to="containerInspectRoute(container)"
                  class="truncate font-semibold text-sm text-indigo-700 hover:underline"
                >
                  {{ cleanContainerName(container.name) }}
                </router-link>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-sm font-semibold tabular-nums text-slate-900">{{ container.cpu.toFixed(1) }}% CPU</span>
                  <router-link
                    :to="containerLogsRoute(container)"
                    class="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                    :aria-label="`View logs for ${cleanContainerName(container.name)}`"
                  >
                    <ScrollText class="h-3.5 w-3.5" />
                  </router-link>
                </div>
              </div>
              <div class="flex flex-wrap justify-between gap-2 text-xs text-slate-600 tabular-nums">
                <span>Mem: {{ container.mem_usage || '—' }}</span>
                <span>Net: {{ container.net_io || '—' }}</span>
              </div>
            </div>
          </div>

          <!-- Desktop Table -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs text-slate-500">
                  <th class="pb-2 pr-3 font-medium">Container</th>
                  <th class="pb-2 pr-3 font-medium">CPU</th>
                  <th class="pb-2 pr-3 font-medium">Memory</th>
                  <th class="pb-2 pr-2 font-medium">Network I/O</th>
                  <th class="pb-2 text-right font-medium">Logs</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="container in usage.busiest"
                  :key="container.id || container.name"
                  class="border-b border-slate-100 last:border-0"
                >
                  <td class="py-3 pr-3 max-w-[180px] truncate">
                    <router-link
                      :to="containerInspectRoute(container)"
                      class="font-medium text-indigo-700 hover:underline"
                    >
                      {{ cleanContainerName(container.name) }}
                    </router-link>
                  </td>
                  <td class="whitespace-nowrap py-3 pr-3 font-medium tabular-nums text-slate-900">
                    {{ container.cpu.toFixed(1) }}%
                  </td>
                  <td class="whitespace-nowrap py-3 pr-3 tabular-nums text-slate-700">
                    {{ container.mem_usage || '—' }}
                  </td>
                  <td class="whitespace-nowrap py-3 pr-2 text-xs tabular-nums text-slate-600">
                    {{ container.net_io || '—' }}
                  </td>
                  <td class="py-3 text-right">
                    <router-link
                      :to="containerLogsRoute(container)"
                      class="inline-flex items-center justify-center rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-indigo-700"
                      :title="`View logs for ${cleanContainerName(container.name)}`"
                      :aria-label="`View logs for ${cleanContainerName(container.name)}`"
                    >
                      <ScrollText class="h-3.5 w-3.5" />
                    </router-link>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>

        <p class="text-xs text-slate-500">
          Sorted by CPU; 100% in this table means one core. Network I/O is cumulative, not a transfer rate.
        </p>
      </section>

      <!-- Exposure Overview -->
      <section class="cyber-card space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-semibold text-slate-900">Exposure overview</h2>
          <router-link to="/access" class="text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
            Providers →
          </router-link>
        </div>
        <p class="text-xs text-slate-600">All methods are optional. App counts reflect saved exposure settings.</p>

        <div class="space-y-3">
          <router-link
            to="/access?tab=cloudflare"
            class="block rounded-lg border border-slate-200 p-3.5 transition hover:border-indigo-300 hover:bg-slate-50/60"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-sm font-semibold text-slate-900">Cloudflare</span>
              <span
                class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
                :class="toneBadgeClasses(cloudflareCard.tone)"
              >
                {{ cloudflareCard.label }}
              </span>
            </div>
            <p class="mt-1.5 text-xs text-slate-600">
              {{ containers ? pluralize(stats.cloudflare, 'app') : '— apps' }} configured
              <span v-if="status && !statusError"> · {{ pluralize(status.ingress_count ?? 0, 'local ingress hostname') }}</span>
            </p>
            <p v-if="cloudflareCard.detailHint" class="mt-1 truncate text-xs text-slate-500">
              {{ cloudflareCard.detailHint }}
            </p>
          </router-link>

          <router-link
            to="/access?tab=tailscale"
            class="block rounded-lg border border-slate-200 p-3.5 transition hover:border-indigo-300 hover:bg-slate-50/60"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-sm font-semibold text-slate-900">Tailscale</span>
              <span class="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                Per-app devices
              </span>
            </div>
            <p class="mt-1.5 text-xs text-slate-600">
              {{ containers ? pluralize(stats.tailscale, 'app') : '— apps' }} configured ·
              {{ containers ? pluralize(stats.tailscaleProxiesRunning, 'app proxy', 'app proxies') : '— app proxies' }} running
            </p>
            <p class="mt-1 text-xs text-slate-500">Device sign-in and connectivity are checked in each app’s Access tab.</p>
          </router-link>

          <router-link
            to="/access?tab=wireguard"
            class="block rounded-lg border border-slate-200 p-3.5 transition hover:border-indigo-300 hover:bg-slate-50/60"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-sm font-semibold text-slate-900">WireGuard</span>
              <span
                class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
                :class="toneBadgeClasses(wireguardCard.tone)"
              >
                {{ wireguardCard.label }}
              </span>
            </div>
            <p class="mt-1.5 text-xs text-slate-600">
              {{ containers ? pluralize(stats.wireguard, 'saved VPN address', 'saved VPN addresses') : '— saved VPN addresses' }} · VPN routing is configured separately.
            </p>
          </router-link>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
          <router-link to="/containers?filter=exposed" class="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
            Manage app exposure <ArrowRight class="h-4 w-4" />
          </router-link>
          <router-link to="/access" class="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline">
            Configure providers
          </router-link>
        </div>
      </section>
    </div>

    <!-- 5. Recent Activity -->
    <section class="cyber-card space-y-4" aria-label="Recent activity">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold text-slate-900">Recent activity</h2>
        <router-link to="/logs?tab=audit" class="text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline">
          View audit log →
        </router-link>
      </div>

      <div v-if="auditLoading" class="space-y-2.5">
        <div v-for="n in 3" :key="n" class="h-9 animate-pulse rounded-lg bg-slate-100"></div>
      </div>

      <div
        v-else-if="auditError && !events.length"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
      >
        <span>{{ auditError }}</span>
        <button type="button" class="text-xs font-semibold underline hover:no-underline" :disabled="loading" @click="refresh">
          Retry
        </button>
      </div>

      <p v-else-if="!events.length" class="text-sm text-slate-600">No recent activity recorded yet.</p>

      <div v-else class="space-y-3">
        <p v-if="auditError" class="text-xs text-amber-800">{{ auditError }} Previous activity is shown.</p>
        <div class="divide-y divide-slate-100">
          <div
            v-for="(event, index) in events"
            :key="event.id || index"
            class="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <div class="min-w-0 flex flex-wrap items-center gap-2 text-sm">
              <span
                class="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium"
                :class="toneBadgeClasses(auditActionTone(event.action))"
              >
                {{ formatAuditAction(event.action) }}
              </span>
              <span class="min-w-0 break-words text-slate-700">{{ auditEventText(event) }}</span>
            </div>
            <time
              class="shrink-0 text-xs text-slate-500"
              :title="eventTime(event.created_at || event.timestamp)"
            >
              {{ formatRelativeTime(event.created_at || event.timestamp) || eventTime(event.created_at || event.timestamp) }}
            </time>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
