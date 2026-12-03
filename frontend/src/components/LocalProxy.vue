<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AlertCircle, CheckCircle2, Network, Plus, RefreshCw, Save, Trash2 } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

interface Route { id: string; host: string; target: string; port: number; enabled: boolean }
interface Config { engine: 'caddy' | 'traefik' | 'nginx'; enabled: boolean; http_port: number; https_port: number; network: string; routes: Route[]; running: boolean }

const { apiFetch } = useApi()
const config = ref<Config>({ engine: 'caddy', enabled: false, http_port: 80, https_port: 443, network: 'docktun-proxy', routes: [], running: false })
const baseline = ref('')
const loading = ref(true)
const saving = ref(false)
const loadError = ref('')
const error = ref('')
const message = ref('')

const engineHelp: Record<Config['engine'], string> = {
  caddy: 'Simple default with automatic HTTPS when DNS and certificates are available.',
  traefik: 'Dynamic, label-friendly routing for users managing many Docker services.',
  nginx: 'Traditional, explicit configuration for familiar Nginx deployments.',
}

const TOKEN_RE = /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/
const HOST_RE = /^[a-zA-Z0-9_.][a-zA-Z0-9_.-]*$/

const dirty = computed(() => !!baseline.value && JSON.stringify(config.value) !== baseline.value)

function routeErrors(route: Route): { host?: string; target?: string; port?: string } {
  const errs: { host?: string; target?: string; port?: string } = {}
  const host = route.host.trim()
  const target = route.target.trim()
  if (!host) errs.host = 'Hostname is required'
  else if (!HOST_RE.test(host)) errs.host = 'Letters, numbers, dots, hyphens, underscores only'
  if (!target) errs.target = 'Container name is required'
  else if (!TOKEN_RE.test(target)) errs.target = 'Docker container name only (no dots, schemes, or ports)'
  if (!Number.isInteger(route.port) || route.port < 1 || route.port > 65535) errs.port = 'Port 1–65535'
  return errs
}

const validationErrors = computed(() => {
  const errs: string[] = []
  if (!Number.isInteger(config.value.http_port) || config.value.http_port < 1 || config.value.http_port > 65535) {
    errs.push('HTTP port must be between 1 and 65535.')
  }
  if (!Number.isInteger(config.value.https_port) || config.value.https_port < 1 || config.value.https_port > 65535) {
    errs.push('HTTPS port must be between 1 and 65535.')
  }
  if (config.value.http_port && config.value.https_port && config.value.http_port === config.value.https_port) {
    errs.push('HTTP and HTTPS ports must be different.')
  }
  const network = config.value.network.trim()
  if (!network || !TOKEN_RE.test(network)) {
    errs.push('Docker network must be a valid name (letters, numbers, hyphens, underscores; cannot start with a hyphen).')
  }

  const seenHosts = new Set<string>()
  config.value.routes.forEach((route, idx) => {
    const rErr = routeErrors(route)
    if (rErr.host) errs.push(`Route ${idx + 1}: ${rErr.host}.`)
    if (rErr.target) errs.push(`Route ${idx + 1}: ${rErr.target}.`)
    if (rErr.port) errs.push(`Route ${idx + 1}: ${rErr.port}.`)
    const normalizedHost = route.host.trim().toLowerCase()
    if (route.enabled && normalizedHost) {
      if (seenHosts.has(normalizedHost)) {
        errs.push(`Duplicate enabled hostname "${route.host.trim()}".`)
      }
      seenHosts.add(normalizedHost)
    }
  })
  return errs
})

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    config.value = await apiFetch<Config>('/api/local-proxy')
    baseline.value = JSON.stringify(config.value)
  } catch (e: any) {
    loadError.value = e.message || 'Could not load local proxy settings'
  } finally {
    loading.value = false
  }
}

function addRoute() {
  config.value.routes.push({ id: `route-${Date.now()}`, host: '', target: '', port: 80, enabled: true })
  error.value = ''
  message.value = ''
}

function removeRoute(index: number) {
  config.value.routes.splice(index, 1)
  error.value = ''
  message.value = ''
}

async function save() {
  if (validationErrors.value.length) {
    error.value = validationErrors.value[0]
    return
  }
  saving.value = true
  error.value = ''
  message.value = ''
  const payload: Config = {
    ...config.value,
    network: config.value.network.trim(),
    routes: config.value.routes.map((r) => ({
      ...r,
      host: r.host.trim(),
      target: r.target.trim(),
    })),
  }
  try {
    config.value = await apiFetch<Config>('/api/local-proxy', { method: 'PUT', body: JSON.stringify(payload) })
    baseline.value = JSON.stringify(config.value)
    message.value = config.value.enabled
      ? `${config.value.engine.charAt(0).toUpperCase() + config.value.engine.slice(1)} local proxy applied and ${config.value.running ? 'running' : 'configured'}.`
      : 'Local proxy settings saved (disabled).'
  } catch (e: any) {
    error.value = e.message || 'Could not apply local proxy settings'
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="cyber-card space-y-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex items-start gap-2.5">
        <div class="rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-indigo-600 mt-0.5">
          <Network class="h-4 w-4" />
        </div>
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-sm font-semibold text-slate-900">Local Reverse Proxy</h2>
            <span
              v-if="!loading && !loadError && config.running"
              class="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
            >
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              RUNNING
            </span>
            <span
              v-else-if="!loading && !loadError && config.enabled"
              class="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700"
            >
              ENABLED · STOPPED
            </span>
            <span
              v-else-if="!loading && !loadError"
              class="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600"
            >
              DISABLED
            </span>
            <span v-if="dirty && !loading && !loadError" class="text-[11px] font-medium text-indigo-600">
              · Unsaved changes
            </span>
          </div>
          <p class="mt-1 text-xs text-slate-600">Optional local routing for hostnames. DockTun creates and uses a dedicated shared Docker network; the proxy stays disabled until you enable it.</p>
        </div>
      </div>

      <button
        v-if="!loading"
        type="button"
        class="cyber-btn-secondary text-xs flex items-center gap-1.5"
        :disabled="saving"
        @click="load"
      >
        <RefreshCw class="h-3.5 w-3.5" />
        <span>Reload</span>
      </button>
    </div>

    <div v-if="loading" role="status" class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600">
      <RefreshCw class="h-3.5 w-3.5 animate-spin text-indigo-600" />
      <span>Loading local proxy settings…</span>
    </div>

    <div v-else-if="loadError" role="alert" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
      <div class="flex items-center gap-2">
        <AlertCircle class="h-4 w-4 shrink-0 text-red-600" />
        <span>{{ loadError }}</span>
      </div>
      <button type="button" class="cyber-btn-secondary text-xs" @click="load">Retry</button>
    </div>

    <template v-else>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <label class="space-y-1 text-xs font-medium text-slate-700">
          Proxy engine
          <select v-model="config.engine" class="cyber-input w-full text-xs" :disabled="saving">
            <option value="caddy">Caddy</option>
            <option value="traefik">Traefik</option>
            <option value="nginx">Nginx</option>
          </select>
        </label>
        <label class="sm:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-800 cursor-pointer">
          <div>
            <span class="font-medium">Enable local reverse proxy</span>
            <span class="block text-[11px] text-slate-500">Starts the managed proxy container and connects enabled route targets.</span>
          </div>
          <input v-model="config.enabled" type="checkbox" class="h-4 w-4 rounded border-slate-300" :disabled="saving">
        </label>
      </div>

      <div class="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-slate-700">
        <p><strong class="text-slate-900">{{ config.engine.charAt(0).toUpperCase() + config.engine.slice(1) }}</strong>: {{ engineHelp[config.engine] }}</p>
        <p class="mt-1 text-slate-600">Choose one engine at a time. Changing engines recreates the managed proxy with the same routes.</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
        <label class="space-y-1 text-xs font-medium text-slate-700">
          HTTP port
          <input
            v-model.number="config.http_port"
            type="number"
            min="1"
            max="65535"
            class="cyber-input w-full text-xs font-mono"
            :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': !Number.isInteger(config.http_port) || config.http_port < 1 || config.http_port > 65535 || config.http_port === config.https_port }"
            :disabled="saving"
          >
          <span class="block text-[10px] font-normal text-slate-500">Host port clients use for plain HTTP.</span>
        </label>
        <label class="space-y-1 text-xs font-medium text-slate-700">
          HTTPS port
          <input
            v-model.number="config.https_port"
            type="number"
            min="1"
            max="65535"
            class="cyber-input w-full text-xs font-mono"
            :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': !Number.isInteger(config.https_port) || config.https_port < 1 || config.https_port > 65535 || config.http_port === config.https_port }"
            :disabled="saving"
          >
          <span class="block text-[10px] font-normal text-slate-500">Host port clients use for HTTPS. Avoid ports already in use.</span>
        </label>
        <label class="space-y-1 text-xs font-medium text-slate-700">
          Docker network
          <input
            v-model="config.network"
            class="cyber-input w-full text-xs font-mono"
            :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': !config.network.trim() || !TOKEN_RE.test(config.network.trim()) }"
            :disabled="saving"
          >
          <span class="block text-[10px] font-normal text-slate-500">Dedicated bridge shared by the proxy and selected targets.</span>
        </label>
      </div>

      <div class="space-y-2.5">
        <div>
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-semibold text-slate-800">Routes ({{ config.routes.length }})</h3>
            <button type="button" class="cyber-btn-secondary text-xs gap-1.5" :disabled="saving" @click="addRoute">
              <Plus class="w-3.5 h-3.5" />
              <span>Add route</span>
            </button>
          </div>
          <p class="mt-1 text-[11px] text-slate-500">Each route maps a hostname to a container's internal HTTP port. It does not publish that container port directly.</p>
        </div>

        <div v-if="!config.routes.length" class="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 py-6 px-4 text-center space-y-2">
          <p class="text-xs font-medium text-slate-700">No routes configured yet.</p>
          <p class="text-[11px] text-slate-500">Add a route to map a local hostname (like <code class="rounded bg-slate-100 px-1 py-0.5 font-mono">jellyfin.home</code>) to a container.</p>
          <button type="button" class="cyber-btn-secondary text-xs gap-1.5" :disabled="saving" @click="addRoute">
            <Plus class="w-3.5 h-3.5" />
            <span>Add first route</span>
          </button>
        </div>

        <div v-for="(route, index) in config.routes" :key="route.id" class="rounded-xl border border-slate-200 bg-slate-50/40 p-3 space-y-2">
          <div class="grid grid-cols-1 sm:grid-cols-[1fr_1fr_96px_auto_auto] gap-2.5 items-start">
            <label class="text-[11px] font-medium text-slate-700">
              Hostname
              <input
                v-model="route.host"
                class="cyber-input mt-1 w-full text-xs font-mono"
                :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': routeErrors(route).host }"
                placeholder="app.home"
                :disabled="saving"
              >
              <span class="block mt-1 text-[10px] font-normal" :class="routeErrors(route).host ? 'text-amber-700' : 'text-slate-500'">
                {{ routeErrors(route).host || 'Resolve this name to the DockTun host.' }}
              </span>
            </label>
            <label class="text-[11px] font-medium text-slate-700">
              Container/service
              <input
                v-model="route.target"
                class="cyber-input mt-1 w-full text-xs font-mono"
                :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': routeErrors(route).target }"
                placeholder="my-app"
                :disabled="saving"
              >
              <span class="block mt-1 text-[10px] font-normal" :class="routeErrors(route).target ? 'text-amber-700' : 'text-slate-500'">
                {{ routeErrors(route).target || 'Docker container name, not a public URL.' }}
              </span>
            </label>
            <label class="text-[11px] font-medium text-slate-700">
              Internal port
              <input
                v-model.number="route.port"
                type="number"
                min="1"
                max="65535"
                class="cyber-input mt-1 w-full text-xs font-mono"
                :class="{ 'border-amber-400 focus:border-amber-500 focus:ring-amber-500': routeErrors(route).port }"
                :disabled="saving"
              >
              <span class="block mt-1 text-[10px] font-normal" :class="routeErrors(route).port ? 'text-amber-700' : 'text-slate-500'">
                {{ routeErrors(route).port || 'App TCP port.' }}
              </span>
            </label>
            <label class="flex items-center gap-1.5 text-xs text-slate-700 sm:pt-7 cursor-pointer">
              <input v-model="route.enabled" type="checkbox" class="h-4 w-4 rounded border-slate-300" :disabled="saving">
              <span>Enabled</span>
            </label>
            <button
              type="button"
              class="cyber-btn-secondary text-xs text-rose-600 hover:bg-rose-50 hover:border-rose-300 sm:mt-5"
              aria-label="Remove route"
              :disabled="saving"
              @click="removeRoute(index)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
          <p class="font-semibold text-slate-700">Example</p>
          <p class="mt-1 font-mono"><code>jellyfin.home</code> → <code>jellyfin</code> → <code>8096</code></p>
          <p class="mt-1">After applying, browse to <code>http://jellyfin.home:{{ config.http_port }}</code> or <code>https://jellyfin.home:{{ config.https_port }}</code>. Your LAN DNS or hosts file must resolve <code>jellyfin.home</code> to the Docker host.</p>
        </div>
      </div>

      <ul v-if="validationErrors.length" role="status" class="rounded-xl border border-amber-200 bg-amber-50 p-3 pl-7 list-disc text-xs text-amber-900 space-y-0.5">
        <li v-for="vErr in validationErrors" :key="vErr">{{ vErr }}</li>
      </ul>

      <div v-if="error" role="alert" class="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
        <div class="flex items-center gap-2">
          <AlertCircle class="h-4 w-4 shrink-0 text-red-600" />
          <span>{{ error }}</span>
        </div>
        <button type="button" class="text-red-700 hover:text-red-900 px-1" aria-label="Dismiss error" @click="error = ''">&times;</button>
      </div>

      <div v-if="message" role="status" class="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
        <div class="flex items-center gap-2">
          <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{{ message }}</span>
        </div>
        <button type="button" class="text-emerald-700 hover:text-emerald-900 px-1" aria-label="Dismiss message" @click="message = ''">&times;</button>
      </div>

      <button type="button" class="cyber-btn w-full gap-1.5" :disabled="saving || !!validationErrors.length" @click="save">
        <Save class="w-3.5 h-3.5" />
        <span>{{ saving ? 'Applying Local Proxy…' : 'Apply Local Proxy Settings' }}</span>
      </button>
    </template>
  </section>
</template>
