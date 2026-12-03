<script setup lang="ts">
import { useClipboardFeedback } from '../composables/useClipboardFeedback'
import CloudflareIngressEditor from '../components/CloudflareIngressEditor.vue'
import { readIngressYaml, originHost } from '../lib/cloudflare-ingress.mjs'
import ProviderSetupGuide from '../components/ProviderSetupGuide.vue'
import { ref, reactive, onMounted, onUnmounted, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Globe,
  ShieldCheck,
  Layers,
  Activity,
  Terminal,
  Archive,
  RotateCcw,
  Plus,
  Trash2,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  Code,
  RefreshCw,
  Zap,
  KeyRound,
  Network,
  Gamepad2,
  Info,
  Search
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
const { apiFetch } = useApi()
const route = useRoute()
const router = useRouter()

function focusApiCredentials() {
  setSubTab('api')
  setTimeout(() => {
    document.getElementById('cloudflare-api-token')?.focus()
  }, 100)
}

interface BackupItem {
  id: number
  created_at: string
  content: string
}

interface MetricsData {
  total_requests?: number
  active_connections?: number
  response_codes?: Record<string, number>
}

interface HealthItem {
  hostname: string
  service: string
  status: string
  latency: string
}

// Active Tab
const configurationReady = ref(false)
const ingressVersion = ref(0)
const activeTab = ref<'overview' | 'ingress' | 'tcp' | 'api' | 'backups'>('overview')

// Config & Rules State
const rules = ref<any[]>([])
const tunnelId = ref('')
const protocol = ref('http2')
const rawYaml = ref('')
const saving = ref(false)
const message = ref<{ type: 'success' | 'error'; text: string; action?: string } | null>(null)

// Metrics & Health State
const metrics = ref<MetricsData | null>(null)
const health = ref<HealthItem[]>([])
const healthLoading = ref(false)
const healthError = ref('')
const tunnelStatus = ref<any>(null)

async function fetchStatus() {
  try {
    tunnelStatus.value = await apiFetch('/api/status')
  } catch {}
}

const connectorToken = ref('')
const connectorPresent = ref(false)
const connectorTunnelId = ref('')
const remoteConfiguration = ref<any>(null)
const remoteConfigurationError = ref('')
const remoteRules = computed(() => (remoteConfiguration.value?.ingress || []).filter((rule: any) => rule.hostname || rule.path))
async function fetchRemoteConfiguration() {
  remoteConfigurationError.value = ''
  try {
    const result = await apiFetch<any>('/api/cloudflare/configuration')
    remoteConfiguration.value = result.config
  } catch (e: any) {
    remoteConfiguration.value = null
    remoteConfigurationError.value = e.message
  }
}
function cleanConnectorToken(raw: string): string {
  let tok = raw.trim()
  const match = tok.match(/--token(?:=|\s+)([^\s"']+)/)
  if (match) return match[1].replace(/["']/g, '').trim()
  if (tok.includes('service install')) {
    const sm = tok.match(/service\s+install\s+([^\s"']+)/)
    if (sm) return sm[1].replace(/["']/g, '').trim()
  }
  return tok.replace(/["']/g, '').trim()
}
async function fetchConnector() {
  try {
    const result = await apiFetch<any>('/api/provider/cloudflare/credentials')
    connectorPresent.value = result.has_token
    connectorTunnelId.value = result.tunnel_id || ''
    if (connectorPresent.value) tunnelId.value = connectorTunnelId.value
    if (result.account_id && !cfAccountId.value) cfAccountId.value = result.account_id
  } catch {}
}
async function saveConnector(clear = false) {
  const tokenVal = clear ? '' : cleanConnectorToken(connectorToken.value)
  if (!clear && !tokenVal) {
    message.value = { type: 'error', text: 'Paste a valid tunnel connector token before saving.' }
    return
  }
  saving.value = true
  try {
    const result = await apiFetch<any>('/api/provider/cloudflare/credentials', { method: 'PUT', body: JSON.stringify({ token: tokenVal }) })
    connectorPresent.value = result.has_token
    connectorTunnelId.value = result.tunnel_id || ''
    if (connectorPresent.value) tunnelId.value = connectorTunnelId.value
    connectorToken.value = ''
    if (tunnelStatus.value?.running) {
      await apiFetch('/api/control/restart', { method: 'POST' })
      await fetchStatus()
      message.value = { type: 'success', text: 'Connector credentials updated and Cloudflare Tunnel restarted.' }
    } else {
      message.value = { type: 'success', text: clear ? 'Switched to local YAML credentials.' : 'Credentials saved. Click Enable Cloudflare to start the tunnel.' }
    }
    await loadConfig()
  } catch (e: any) { message.value = { type: 'error', text: e.message } }
  finally { saving.value = false }
}
async function controlProvider(action: 'start' | 'stop') {
  saving.value = true
  try {
    if (action === 'start' && connectorToken.value.trim()) {
      const tokenVal = cleanConnectorToken(connectorToken.value)
      if (!tokenVal) {
        message.value = { type: 'error', text: 'Paste a valid tunnel connector token.' }
        return
      }
      const res = await apiFetch<any>('/api/provider/cloudflare/credentials', { method: 'PUT', body: JSON.stringify({ token: tokenVal }) })
      connectorPresent.value = res.has_token
      connectorToken.value = ''
    }
    await apiFetch(`/api/control/${action}`, { method: 'POST' })
    await fetchStatus()
    message.value = { type: 'success', text: action === 'start' ? 'Cloudflare start requested. Check its status and logs for the connection result.' : 'Cloudflare stopped. Other providers keep their own state.' }
  } catch (e: any) { message.value = { type: 'error', text: e.message } }
  finally { saving.value = false }
}

// Backups State
const backups = ref<BackupItem[]>([])
const backupsLoading = ref(false)
const backupsError = ref('')
const confirmRestoreBackupId = ref<number | null>(null)

// TCP Command Generator State
const tcpForm = reactive({
  hostname: '',
  local_url: 'localhost:2222',
  mode: 'foreground' as 'foreground' | 'nohup' | 'systemd'
})
const generatedTcpCmd = ref('')
const tcpError = ref('')
const tcpGenerating = ref(false)

// Cloudflare API Remote Info State
const cfApiToken = ref('')
const cfAccountId = ref(localStorage.getItem('docktun_cf_account_id') || '')
const cfZoneId = ref(localStorage.getItem('docktun_cf_zone_id') || '')
const cfApiHasToken = ref(false)
const cfApiMaskedToken = ref('')
const cfRemoteTunnel = ref<any>(null)
const cfApiLoading = ref(false)
const cfApiError = ref('')
const cfApiSuccess = ref(false)

// Clipboard Feedback
const copiedKey = ref<string | null>(null)
const configClipboard = useClipboardFeedback<string>(
  key => { copiedKey.value = key },
  err => { message.value = { type: 'error', text: err } }
)
function copyText(key: string, text: string) {
  return configClipboard.copy(key, text)
}

const knownContainers = ref<any[]>([])
function extractTargetHost(service: string): string {
  const host = originHost(service)
  return knownContainers.value.some(item => item.name?.replace(/^\//, '') === host) ? host : ''
}
function onIngressSaved(result: any) {
  if (connectorPresent.value) remoteConfiguration.value = result.config
  else { rawYaml.value = result.content; parseYaml(result.content) }
  void fetchStatus(); void loadBackups(); void fetchHealth()
}

// Load YAML Config
async function loadConfig() {
  try {
    if (connectorPresent.value) { await fetchRemoteConfiguration(); return }
    const data = await apiFetch<{ content: string }>('/api/config')
    rawYaml.value = data.content
    parseYaml(data.content)
  } catch (e: any) {
    message.value = { type: 'error', text: 'Failed to load config: ' + e.message }
  }
}

function parseYaml(content: string) {
  const { config } = readIngressYaml(content)
  tunnelId.value = config.tunnel || ''
  protocol.value = config.protocol || 'auto'
  rules.value = (config.ingress || []).filter((rule: any) => rule.hostname || rule.path)
}

async function restartTunnel() {
  saving.value = true
  try {
    await apiFetch('/api/control/restart', { method: 'POST' })
    message.value = { type: 'success', text: 'Cloudflare restart requested. Check connection status and logs.' }
    setTimeout(() => (message.value = null), 3500)
  } catch (e: any) {
    message.value = { type: 'error', text: 'Restart failed: ' + e.message }
  } finally {
    saving.value = false
  }
}

// Fetch Metrics & Health
async function fetchMetrics() {
  try {
    metrics.value = await apiFetch<MetricsData>('/api/metrics')
  } catch {}
}

async function fetchHealth() {
  healthLoading.value = true
  healthError.value = ''
  try {
    health.value = (await apiFetch<HealthItem[]>('/api/health?force=true')) || []
  } catch (e: any) {
    healthError.value = e.message || 'Unable to check active routes'
    health.value = []
  } finally {
    healthLoading.value = false
  }
}

// Fetch Backups
async function loadBackups() {
  backupsLoading.value = true
  backupsError.value = ''
  try {
    backups.value = (await apiFetch<BackupItem[]>('/api/config/backups')) || []
  } catch (e: any) {
    backups.value = []
    backupsError.value = e.message || 'Could not load configuration snapshots'
  } finally {
    backupsLoading.value = false
  }
}

async function createManualBackup() {
  backupsLoading.value = true
  backupsError.value = ''
  try {
    await apiFetch('/api/config/backups', { method: 'POST' })
    message.value = { type: 'success', text: 'Config backup snapshot created.' }
    await loadBackups()
  } catch (e: any) {
    message.value = { type: 'error', text: 'Failed to create backup: ' + e.message }
  } finally {
    backupsLoading.value = false
  }
}

async function restoreBackup(b: BackupItem) {
  if (connectorPresent.value) { message.value = { type: 'error', text: 'These snapshots belong to local YAML. Switch to local YAML credentials before restoring one.' }; return }
  if (confirmRestoreBackupId.value !== b.id) {
    confirmRestoreBackupId.value = b.id
    return
  }
  confirmRestoreBackupId.value = null
  saving.value = true
  try {
    const latest = await apiFetch<any>('/api/config')
    await apiFetch('/api/config', { method: 'PUT', body: JSON.stringify({ content: b.content, expected_content: latest.content, sync_dns: false }) })
    rawYaml.value = b.content
    parseYaml(b.content)
    ingressVersion.value++
    await loadBackups()
    message.value = { type: 'success', text: 'Backup restored exactly. Restart the connector to apply the local configuration.' }
  } catch (e: any) { message.value = { type: 'error', text: e.message } }
  finally { saving.value = false }
}

// Generate TCP Command
async function generateTcpCommand() {
  tcpError.value = ''
  const host = tcpForm.hostname.trim()
  const localUrl = tcpForm.local_url.trim()
  if (!host) {
    tcpError.value = 'Enter a Cloudflare hostname (e.g. ssh.example.com).'
    return
  }
  if (/[\s/:]/.test(host)) {
    tcpError.value = 'Enter only the hostname without http://, ports, or paths.'
    return
  }
  if (!localUrl || /\s/.test(localUrl)) {
    tcpError.value = 'Enter a valid local client binding (e.g. localhost:2222).'
    return
  }
  tcpGenerating.value = true
  try {
    const data = await apiFetch<{ command: string }>('/api/tcp-access/generate', {
      method: 'POST',
      body: JSON.stringify({ ...tcpForm, hostname: host, local_url: localUrl }),
    })
    generatedTcpCmd.value = data.command
  } catch (e: any) {
    tcpError.value = e.message || 'Could not generate TCP command from server; showing local CLI command.'
    generatedTcpCmd.value = `cloudflared access tcp --hostname ${host} --url ${localUrl}`
  } finally {
    tcpGenerating.value = false
  }
}

// Cloudflare Remote API Integration & Automated DNS
const syncLoading = ref(false)
const wildcardDomainInput = ref('')
const wildcardLoading = ref(false)
const wildcardError = ref('')
const wildcardSuccess = ref('')
const syncResults = ref<any[] | null>(null)

async function loadBackendCfSettings() {
  try {
    const s = await apiFetch<any>('/api/cloudflare/settings')
    if (s.account_id) cfAccountId.value = s.account_id
    if (s.zone_id) cfZoneId.value = s.zone_id
    if (s.has_token) {
      cfApiHasToken.value = true
      cfApiMaskedToken.value = s.masked_token || '••••••••'
    }
  } catch {}
}

async function saveCfApiCredentials() {
  cfApiError.value = ''
  if (!cfApiHasToken.value && !cfApiToken.value.trim()) {
    cfApiError.value = 'Enter a Cloudflare API token before saving.'
    return
  }
  cfApiLoading.value = true
  try {
    if (cfAccountId.value) {
      localStorage.setItem('docktun_cf_account_id', cfAccountId.value)
    }
    if (cfZoneId.value) {
      localStorage.setItem('docktun_cf_zone_id', cfZoneId.value)
    }

    await apiFetch('/api/cloudflare/settings', {
      method: 'POST',
      body: JSON.stringify({
        api_token: cfApiToken.value.trim(),
        account_id: cfAccountId.value.trim(),
        zone_id: cfZoneId.value.trim(),
      }),
    })

    cfApiSuccess.value = true
    cfApiToken.value = ''
    await loadBackendCfSettings()
    await fetchRemoteTunnelInfo()
    await fetchAccessApps()
    if (connectorPresent.value) await fetchRemoteConfiguration()
    setTimeout(() => (cfApiSuccess.value = false), 3500)
  } catch (err: any) {
    cfApiError.value = 'Failed to save settings: ' + err.message
  } finally {
    cfApiLoading.value = false
  }
}

const dnsInspectHost = ref('')
const dnsInspectLoading = ref(false)
const dnsInspectResult = ref<any>(null)
const dnsInspectError = ref('')
const dnsInspectSuccess = ref('')
const dnsReplaceLoading = ref(false)
const confirmReplaceDns = ref(false)

async function inspectDnsRecord() {
  const host = dnsInspectHost.value.trim().replace(/^https?:\/\//i, '').split('/')[0]
  dnsInspectError.value = ''
  dnsInspectSuccess.value = ''
  confirmReplaceDns.value = false
  if (!host) {
    dnsInspectError.value = 'Enter a subdomain hostname to inspect (e.g. app.yourdomain.com).'
    return
  }
  dnsInspectHost.value = host
  dnsInspectLoading.value = true
  dnsInspectResult.value = null
  try {
    const res = await apiFetch<any>(`/api/cloudflare/dns-check?hostname=${encodeURIComponent(host)}`)
    dnsInspectResult.value = res
  } catch (err: any) {
    dnsInspectError.value = err.message || 'Failed to inspect Cloudflare DNS record'
  } finally {
    dnsInspectLoading.value = false
  }
}

async function forceReplaceDnsRecord() {
  const host = dnsInspectHost.value.trim()
  if (!host) return
  if (!confirmReplaceDns.value) {
    confirmReplaceDns.value = true
    return
  }
  confirmReplaceDns.value = false
  dnsReplaceLoading.value = true
  dnsInspectError.value = ''
  dnsInspectSuccess.value = ''
  try {
    const res = await apiFetch<any>('/api/cloudflare/dns-replace', {
      method: 'POST',
      body: JSON.stringify({ hostname: host }),
    })
    await inspectDnsRecord()
    dnsInspectSuccess.value = res.message || `DNS record for ${host} replaced and routed to this tunnel.`
  } catch (err: any) {
    dnsInspectError.value = err.message || 'Failed to replace DNS record'
  } finally {
    dnsReplaceLoading.value = false
  }
}

async function syncAllDnsRoutes(force = false) {
  syncLoading.value = true
  syncResults.value = null
  try {
    const url = force ? '/api/cloudflare/sync-all?force=true' : '/api/cloudflare/sync-all'
    const res = await apiFetch<any>(url, { method: 'POST' })
    syncResults.value = res.synced || []
    const successCount = res.synced?.filter((s: any) => s.success).length || 0
    const failList = res.synced?.filter((s: any) => !s.success) || []

    if (failList.length > 0) {
      const errDetails = failList.map((f: any) => f.error ? `${f.hostname}: ${f.error}` : f.hostname).join('; ')
      const isTokenReq = errDetails.toLowerCase().includes('token required')
      message.value = {
        type: 'error',
        text: `DNS Sync: ${successCount} verified, ${failList.length} failed (${errDetails}).`,
        action: isTokenReq ? 'token_required' : 'force_overwrite',
      }
    } else {
      message.value = {
        type: 'success',
        text: `Successfully synced ${successCount} DNS routes in Cloudflare!`,
      }
      setTimeout(() => (message.value = null), 6000)
    }
  } catch (err: any) {
    message.value = { type: 'error', text: 'Cloudflare DNS sync failed: ' + err.message }
  } finally {
    syncLoading.value = false
  }
}

async function createWildcardRoute() {
  wildcardError.value = ''
  wildcardSuccess.value = ''
  const dom = wildcardDomainInput.value.trim().replace(/^https?:\/\//i, '').replace(/^\*\./, '').split('/')[0]
  if (!dom || !dom.includes('.') || /\s/.test(dom)) {
    wildcardError.value = 'Enter a valid root domain (e.g. yourdomain.com).'
    return
  }
  wildcardDomainInput.value = dom
  wildcardLoading.value = true
  try {
    const res = await apiFetch<any>('/api/cloudflare/create-wildcard', {
      method: 'POST',
      body: JSON.stringify({ domain: dom }),
    })
    const okMsg = res.message || `Wildcard *.${dom} created in Cloudflare!`
    wildcardSuccess.value = okMsg
    message.value = { type: 'success', text: okMsg }
    setTimeout(() => (message.value = null), 6000)
  } catch (err: any) {
    wildcardError.value = 'Failed to create wildcard: ' + err.message
  } finally {
    wildcardLoading.value = false
  }
}

async function fetchRemoteTunnelInfo() {
  cfApiLoading.value = true
  cfApiError.value = ''
  try {
    const data = await apiFetch<any>('/api/cloudflare/tunnel')
    if (data && !data.error) {
      cfRemoteTunnel.value = data
    } else if (data && data.error) {
      cfApiError.value = data.error
    }
  } catch (err: any) {
    if (cfApiHasToken.value || cfApiToken.value) {
      cfApiError.value = 'Cloudflare API query: ' + err.message
    }
  } finally {
    cfApiLoading.value = false
  }
}

interface AccessApp {
  id: string
  name: string
  domain: string
  type: string
  session_duration: string
  created_at?: string
}

const accessApps = ref<AccessApp[]>([])
const loadingAccessApps = ref(false)
const accessAppsError = ref('')
const accessAppError = ref('')
const accessAppSuccess = ref('')
const confirmDeleteAccessId = ref<string | null>(null)
const newAccessAppHost = ref('')
const newAccessAppEmails = ref('')
const newAccessAppAuthType = ref<'email' | 'domain' | 'everyone' | 'ip' | 'bypass_ip'>('email')
const newAccessAppSession = ref('24h')
const creatingAccessApp = ref(false)

async function fetchAccessApps() {
  if (!cfApiHasToken.value && !cfApiToken.value) return
  loadingAccessApps.value = true
  accessAppsError.value = ''
  try {
    const data = await apiFetch<AccessApp[]>('/api/cloudflare/access-apps')
    if (Array.isArray(data)) {
      accessApps.value = data
    }
  } catch (err: any) {
    accessAppsError.value = err.message || 'Failed to query Zero Trust Access applications'
  } finally {
    loadingAccessApps.value = false
  }
}

async function createAccessApp() {
  accessAppError.value = ''
  accessAppSuccess.value = ''
  const host = newAccessAppHost.value.trim().replace(/^https?:\/\//i, '').split('/')[0]
  if (!host || /\s/.test(host)) {
    accessAppError.value = 'Enter a valid hostname (e.g. sonarr.yourdomain.com).'
    return
  }
  const policyValues = newAccessAppEmails.value.trim()
  if (newAccessAppAuthType.value !== 'everyone' && !policyValues) {
    accessAppError.value = 'Enter at least one allowed email, domain, or IP/CIDR for this authentication policy.'
    return
  }
  creatingAccessApp.value = true
  try {
    await apiFetch('/api/cloudflare/access-apps', {
      method: 'POST',
      body: JSON.stringify({
        hostname: host,
        auth_type: newAccessAppAuthType.value,
        emails: policyValues,
        session_duration: newAccessAppSession.value,
      }),
    })
    newAccessAppHost.value = ''
    newAccessAppEmails.value = ''
    accessAppSuccess.value = `Zero Trust Access wall enabled for ${host}.`
    await fetchAccessApps()
  } catch (err: any) {
    accessAppError.value = err.message || 'Failed to create Zero Trust Access application'
  } finally {
    creatingAccessApp.value = false
  }
}

async function deleteAccessApp(id: string, name: string) {
  accessAppError.value = ''
  accessAppSuccess.value = ''
  if (confirmDeleteAccessId.value !== id) {
    confirmDeleteAccessId.value = id
    return
  }
  confirmDeleteAccessId.value = null
  try {
    await apiFetch(`/api/cloudflare/access-apps/${id}`, { method: 'DELETE' })
    accessAppSuccess.value = `Removed Zero Trust Access protection for ${name}.`
    await fetchAccessApps()
  } catch (err: any) {
    accessAppError.value = err.message || 'Failed to delete Zero Trust application'
  }
}

let metricsTimer: any = null

function setSubTab(tab: 'overview' | 'ingress' | 'tcp' | 'api' | 'backups') {
  activeTab.value = tab
  router.replace({ query: { ...route.query, sub: tab } })
}

watch(
  () => route.query.sub,
  (newSub) => {
    if (newSub && ['overview', 'ingress', 'tcp', 'api', 'backups', 'health'].includes(newSub as string)) {
      activeTab.value = newSub === 'health' ? 'overview' : (newSub as any)
    }
  }
)

let unmounted = false

onMounted(async () => {
  apiFetch<any[]>('/api/docker/containers').then(items => { if (!unmounted) knownContainers.value = items || [] }).catch(() => {})
  await fetchConnector()
  if (unmounted) return
  configurationReady.value = true
  const sub = route.query.sub as string
  if (sub && ['overview', 'ingress', 'tcp', 'api', 'backups', 'health'].includes(sub)) {
    if (sub === 'health') activeTab.value = 'overview'
    else activeTab.value = sub as any
  }

  await loadConfig()
  if (unmounted) return
  await loadBackendCfSettings()
  if (unmounted) return
  fetchStatus()
  fetchMetrics()
  fetchHealth()
  loadBackups()
  if (cfApiHasToken.value || cfApiToken.value) {
    fetchRemoteTunnelInfo()
    fetchAccessApps()
  }

  // Poll telemetry every 10s
  metricsTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      fetchStatus()
      fetchMetrics()
    }
  }, 10000)
})

onUnmounted(() => {
  unmounted = true
  if (metricsTimer) {
    clearInterval(metricsTimer)
    metricsTimer = null
  }
})
</script>

<template>
  <div class="space-y-6">

    <!-- Header (shown when standalone page) -->
    <div v-if="!embedded" class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div class="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-600">
          <Globe class="h-3.5 w-3.5 text-cyan-600" />
          <span>Cloudflare Tunnel Hub (Argo Tunnel)</span>
        </div>
        <h1 class="text-2xl font-bold tracking-tight text-slate-900">Cloudflare Tunnel (Argo Tunnel)</h1>
        <p class="text-xs text-slate-600">
          Manage remote edge routing, ingress hostnames, live edge traffic, and client TCP access.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          @click="restartTunnel"
          :disabled="saving"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs text-amber-700 hover:border-amber-600 hover:bg-amber-50/40"
          title="Restart Cloudflare Tunnel daemon"
        >
          <RotateCcw class="h-3.5 w-3.5" :class="saving ? 'animate-spin' : ''" />
          <span>Restart Tunnel</span>
        </button>
        <button
          @click="loadConfig"
          :disabled="saving"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs text-slate-700"
        >
          <RefreshCw class="h-3.5 w-3.5" />
          <span>Reload</span>
        </button>
      </div>
    </div>
    <!-- Mini actions bar when embedded in RemoteAccessView -->
    <div v-else class="flex flex-wrap items-center justify-between gap-3 pb-1">
      <div class="flex items-center gap-2 text-xs text-slate-600">
        <span class="inline-flex items-center gap-1.5 font-medium" :class="tunnelStatus?.running ? 'text-emerald-700' : 'text-slate-600'">
          <span class="h-2 w-2 rounded-full" :class="tunnelStatus?.running ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'"></span>
          {{ tunnelStatus?.running ? 'Cloudflare (Argo) Tunnel Running' : tunnelStatus?.status === 'disabled' ? 'Cloudflare (Argo) Tunnel Optional' : 'Cloudflare (Argo) Tunnel Stopped' }}
        </span>
        <span v-if="connectorPresent" class="text-slate-300">·</span>
        <span v-if="connectorPresent" class="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">✓ Connector token active</span>
      </div>
      <div class="flex items-center gap-2">
        <button
          @click="controlProvider(tunnelStatus?.running ? 'stop' : 'start')"
          :disabled="saving"
          :class="tunnelStatus?.running ? 'cyber-btn-secondary text-xs' : 'cyber-btn text-xs'"
        >
          {{ saving ? 'Working…' : tunnelStatus?.running ? 'Disable Cloudflare' : 'Enable Cloudflare' }}
        </button>
        <button
          @click="restartTunnel"
          :disabled="saving"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs text-amber-700 hover:border-amber-600 hover:bg-amber-50/40"
          title="Restart Cloudflare Tunnel daemon"
        >
          <RotateCcw class="h-3.5 w-3.5" :class="saving ? 'animate-spin' : ''" />
          <span>Restart Tunnel</span>
        </button>
        <button
          @click="loadConfig"
          :disabled="saving"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs text-slate-700"
        >
          <RefreshCw class="h-3.5 w-3.5" />
          <span>Reload</span>
        </button>
      </div>
    </div>

    <!-- Navigation Tabs -->
    <div class="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white/60 p-1 rounded-xl text-xs">
      <button
        @click="setSubTab('overview')"
        class="flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors whitespace-nowrap"
        :class="activeTab === 'overview' ? 'bg-slate-100 text-cyan-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'"
      >
        <Activity class="h-3.5 w-3.5" />
        <span>Overview & Diagnostics</span>
      </button>

      <button
        @click="setSubTab('ingress')"
        class="flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors whitespace-nowrap"
        :class="activeTab === 'ingress' ? 'bg-slate-100 text-cyan-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'"
      >
        <Layers class="h-3.5 w-3.5" />
        <span>Ingress Routes ({{ connectorPresent ? remoteRules.length : rules.length }})</span>
      </button>

      <button
        @click="setSubTab('tcp')"
        class="flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors whitespace-nowrap"
        :class="activeTab === 'tcp' ? 'bg-slate-100 text-cyan-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'"
      >
        <Terminal class="h-3.5 w-3.5" />
        <span>TCP Client Access</span>
      </button>

      <button
        @click="setSubTab('api')"
        class="flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors whitespace-nowrap"
        :class="activeTab === 'api' ? 'bg-slate-100 text-cyan-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'"
      >
        <KeyRound class="h-3.5 w-3.5" />
        <span>Cloudflare API & Edge</span>
        <span v-if="cfRemoteTunnel" class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
      </button>

      <button
        @click="setSubTab('backups')"
        class="flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors whitespace-nowrap"
        :class="activeTab === 'backups' ? 'bg-slate-100 text-cyan-600 shadow-sm' : 'text-slate-600 hover:text-slate-800'"
      >
        <Archive class="h-3.5 w-3.5" />
        <span>Backups ({{ backups.length }})</span>
      </button>
    </div>

    <!-- Alert / Toast Feedback -->
    <div
      v-if="message"
      class="rounded-lg border p-3 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2"
      :class="message.type === 'success' ? 'border-emerald-500/40 bg-emerald-50/30 text-emerald-700' : 'border-red-500/40 bg-red-50/30 text-red-700'"
    >
      <div class="flex items-center gap-2">
        <CheckCircle2 v-if="message.type === 'success'" class="h-4 w-4 text-emerald-600 shrink-0" />
        <AlertCircle v-else class="h-4 w-4 text-red-600 shrink-0" />
        <span>{{ message.text }}</span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          v-if="message.action === 'token_required'"
          @click="focusApiCredentials"
          class="cyber-btn-secondary text-[11px] px-2.5 py-1 text-cyan-700 border-cyan-300 bg-cyan-100/60 hover:bg-cyan-200/60 font-sans font-bold flex items-center gap-1"
          title="Enter your API token in API credentials tab"
        >
          <KeyRound class="h-3 w-3 text-cyan-600" />
          <span>Enter API token (Tab 4)</span>
        </button>
        <button
          v-else-if="message.action === 'force_overwrite'"
          @click="syncAllDnsRoutes(true)"
          :disabled="syncLoading"
          class="cyber-btn-secondary text-[11px] px-2.5 py-1 text-red-700 border-red-300 bg-red-100/60 hover:bg-red-200/60 font-sans font-bold flex items-center gap-1"
          title="Delete conflicting old records and recreate clean CNAME for this tunnel"
        >
          <RotateCcw class="h-3 w-3 text-red-600" :class="syncLoading ? 'animate-spin' : ''" />
          <span>Force Overwrite Now</span>
        </button>
        <button @click="message = null" aria-label="Dismiss message" class="rounded px-1.5 py-0.5 text-slate-600 hover:bg-black/5 hover:text-slate-800">
          &times;
        </button>
      </div>
    </div>
    <!-- ======================================================== -->
    <!-- TAB 1: OVERVIEW & DIAGNOSTICS                            -->
    <!-- ======================================================== -->
    <div v-if="activeTab === 'overview'" class="space-y-5">
      <!-- Quick Telemetry Row (Shown when standalone page) -->
      <div v-if="!embedded" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <!-- Tunnel Status -->
        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Tunnel Identity (Argo Tunnel)</span>
            <Globe class="h-4 w-4 text-cyan-600" />
          </div>
          <div class="font-mono text-sm font-bold text-slate-900 truncate" :title="tunnelId">
            {{ tunnelId || 'Not configured' }}
          </div>
          <div class="flex items-center gap-2 text-[11px] text-slate-600">
            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 font-mono">{{ protocol }}</span>
            <span
              class="flex items-center gap-1 font-semibold"
              :class="tunnelStatus?.running ? 'text-emerald-600' : tunnelStatus?.status === 'disabled' ? 'text-slate-600' : 'text-red-600'"
            >
              <span
                class="h-2 w-2 rounded-full"
                :class="tunnelStatus?.running ? 'bg-emerald-500 animate-pulse' : tunnelStatus?.status === 'disabled' ? 'bg-slate-400' : 'bg-red-500'"
              ></span>
              {{ tunnelStatus?.running ? 'Active' : tunnelStatus?.status === 'disabled' ? 'Optional' : (tunnelStatus?.status ? `Degraded (${tunnelStatus.status})` : 'Stopped') }}
            </span>
          </div>
        </div>

        <!-- Total Requests -->
        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Total Routed Requests</span>
            <Activity class="h-4 w-4 text-emerald-600" />
          </div>
          <div class="text-2xl font-bold font-mono text-emerald-600">
            {{ tunnelStatus?.running ? (metrics?.total_requests?.toLocaleString() || '0') : '0' }}
          </div>
          <p class="text-[11px] text-slate-500">Cumulative ingress proxy traffic</p>
        </div>

        <!-- Active Connections -->
        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Active Edge Conns</span>
            <Network class="h-4 w-4 text-violet-600" />
          </div>
          <div class="text-2xl font-bold font-mono text-violet-700">
            {{ tunnelStatus?.running ? (metrics?.active_connections ?? 0) : 0 }}
          </div>
          <p class="text-[11px] text-slate-500">QUIC / HTTP2 streams to Cloudflare edge</p>
        </div>

        <!-- Active Hostnames -->
        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Public Hostnames</span>
            <Layers class="h-4 w-4 text-amber-600" />
          </div>
          <div class="text-2xl font-bold font-mono text-amber-700">
            {{ connectorPresent ? remoteRules.length : rules.length }}
          </div>
          <p class="text-[11px] text-slate-500">Active ingress mappings</p>
        </div>
      </div>

      <!-- Compact Live Traffic Row (When embedded in Remote Access) -->
      <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Total Routed Requests</span>
            <Activity class="h-4 w-4 text-emerald-600" />
          </div>
          <div class="text-2xl font-bold font-mono text-emerald-600">
            {{ tunnelStatus?.running ? (metrics?.total_requests?.toLocaleString() || '0') : '0' }}
          </div>
          <p class="text-[11px] text-slate-500">Cumulative ingress proxy traffic</p>
        </div>

        <div class="cyber-card p-4 space-y-2">
          <div class="flex items-center justify-between text-xs text-slate-600">
            <span class="uppercase tracking-wider font-semibold text-[10px]">Active Edge Conns</span>
            <Network class="h-4 w-4 text-violet-600" />
          </div>
          <div class="text-2xl font-bold font-mono text-violet-700">
            {{ tunnelStatus?.running ? (metrics?.active_connections ?? 0) : 0 }}
          </div>
          <p class="text-[11px] text-slate-500">QUIC / HTTP2 streams to Cloudflare edge</p>
        </div>
      </div>

      <!-- Cloudflare Connector Control & Token -->
      <section class="cyber-card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-semibold text-slate-900">Cloudflare connector</h2>
            <p class="text-sm text-slate-600">{{ tunnelStatus?.running ? 'Running' : 'Stopped' }} · Independent of Tailscale and WireGuard.</p>
          </div>
          <button :class="tunnelStatus?.running ? 'cyber-btn-secondary' : 'cyber-btn'" :disabled="saving" @click="controlProvider(tunnelStatus?.running ? 'stop' : 'start')">
            {{ saving ? 'Working…' : tunnelStatus?.running ? 'Disable Cloudflare' : 'Enable Cloudflare' }}
          </button>
        </div>
        <p class="text-sm text-slate-600">
          Use a tunnel connector token for a remotely managed tunnel, or keep a local YAML configuration and credentials file. Token-based tunnels use public-hostname rules managed in Cloudflare. Ingress Routes edits either tunnel mode and supports Docker, LAN and VM origins. The Cloudflare API token in Tab 4 is a separate credential for DNS and account operations.
        </p>
        <label class="block text-sm space-y-1">
          <span>Tunnel connector token</span>
          <input
            v-model="connectorToken"
            type="password"
            autocomplete="off"
            class="cyber-input w-full"
            :placeholder="connectorPresent ? 'Token saved — enter a replacement' : 'Paste tunnel connector token'"
          />
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <button class="cyber-btn-secondary text-xs" :disabled="saving || !connectorToken.trim()" @click="saveConnector()">Save connector token</button>
          <button v-if="connectorPresent" class="cyber-btn-secondary text-xs" :disabled="saving" @click="saveConnector(true)">Use local YAML credentials</button>
          <span v-if="connectorPresent" class="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium ml-1">✓ Connector token active</span>
        </div>
      </section>

      <!-- Cloudflare Setup & Credentials Guide -->
      <ProviderSetupGuide provider="cloudflare" :collapsible="true" :default-open="!connectorPresent" />

      <!-- Diagnostic Alert Banner when Tunnel is Degraded -->
      <div
        v-if="tunnelStatus && !tunnelStatus.running && !['stopped', 'created', 'not installed', 'disabled'].includes(tunnelStatus.status)"
        class="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
      >
        <div class="flex items-start gap-2.5">
          <AlertCircle class="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
          <div class="space-y-1.5">
            <p class="font-semibold text-red-800">
              Cloudflare Tunnel Daemon is {{ tunnelStatus.status || 'degraded' }}
            </p>
            <p v-if="tunnelStatus.last_error" class="font-mono text-[11px] text-red-800 bg-white/80 p-2.5 rounded-lg border border-red-200 whitespace-pre-wrap leading-relaxed">
              {{ tunnelStatus.last_error }}
            </p>
            <p v-else class="text-red-700 text-[11px]">
              The container is not active. Check credentials in /etc/cloudflared/credentials.json or restart the tunnel daemon.
            </p>
          </div>
        </div>
        <button
          @click="restartTunnel"
          :disabled="saving"
          class="cyber-btn-danger text-xs flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
        >
          <RotateCcw class="h-3 w-3" :class="saving ? 'animate-spin' : ''" />
          <span>Restart Daemon</span>
        </button>
      </div>

      <!-- HTTP Status Code Breakdown -->
      <div v-if="metrics?.response_codes && Object.keys(metrics.response_codes).length" class="cyber-card p-4 space-y-3">
        <h3 class="text-xs font-bold uppercase tracking-wider text-slate-600">Edge Response Codes</h3>
        <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
          <div
            v-for="(count, code) in metrics.response_codes"
            :key="code"
            class="rounded border border-slate-200 bg-slate-50 p-2.5 text-center font-mono"
          >
            <div
              class="text-xs font-bold"
              :class="String(code).startsWith('2') ? 'text-emerald-600' : String(code).startsWith('4') ? 'text-amber-600' : 'text-red-600'"
            >
              HTTP {{ code }}
            </div>
            <div class="text-sm font-bold text-slate-800 mt-1">{{ count }}</div>
          </div>
        </div>
      </div>

      <!-- Ingress Service Health & Latency -->
      <div class="cyber-card p-5 space-y-4">
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2">
            <Activity class="h-4 w-4 text-cyan-600" />
            <h3 class="text-sm font-bold text-slate-900">Live Ingress Target Health & Latency</h3>
          </div>
          <button
            @click="fetchHealth"
            :disabled="healthLoading"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5"
          >
            <RefreshCw class="h-3 w-3" :class="healthLoading ? 'animate-spin' : ''" />
            <span>{{ healthLoading ? 'Checking…' : 'Check Latency' }}</span>
          </button>
        </div>

        <div v-if="healthError" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-center justify-between gap-2">
          <span>{{ healthError }}</span>
          <button type="button" class="cyber-btn-secondary text-[11px]" @click="fetchHealth">Retry</button>
        </div>
        <div v-else-if="healthLoading && health.length === 0" role="status" class="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
          <RefreshCw class="h-3.5 w-3.5 animate-spin text-cyan-600" />
          <span>Probing configured ingress targets…</span>
        </div>
        <div v-else-if="health.length === 0" class="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-6 text-center text-xs text-slate-500 font-mono">
          No probeable ingress targets are configured.
        </div>

        <div v-else class="divide-y divide-slate-200/80">
          <div
            v-for="h in health"
            :key="h.hostname"
            class="flex items-center justify-between py-2.5 text-xs font-mono"
          >
            <div>
              <div class="font-bold text-slate-800 flex items-center gap-2">
                <span>{{ h.hostname }}</span>
                <a
                  :href="`https://${h.hostname}`"
                  target="_blank"
                  rel="noopener"
                  class="text-slate-500 hover:text-cyan-700"
                >
                  <ExternalLink class="h-3 w-3" />
                </a>
              </div>
              <div class="text-[11px] text-slate-500 flex items-center gap-2">
                <span>{{ h.service }}</span>
                <router-link
                  v-if="extractTargetHost(h.service)"
                  :to="'/containers?name=' + encodeURIComponent(extractTargetHost(h.service))"
                  class="text-cyan-600 hover:underline text-[10px]"
                  :title="`Inspect container '${extractTargetHost(h.service)}'`"
                >
                  (inspect container)
                </router-link>
              </div>
            </div>

            <div class="flex items-center gap-3">
              <span class="text-slate-600">{{ h.latency }}</span>
              <span
                class="rounded border px-2 py-0.5 text-[10px] uppercase font-semibold"
                :class="h.status === 'up' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700' : 'border-red-500/40 bg-red-500/10 text-red-700'"
              >
                {{ h.status }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ======================================================== -->
    <!-- Ingress routes for local and Cloudflare-managed tunnels -->
    <CloudflareIngressEditor
      v-if="configurationReady"
      v-show="activeTab === 'ingress'"
      :key="String(connectorPresent) + connectorTunnelId + ingressVersion"
      :remote="connectorPresent"
      :tunnel-id="tunnelId"
      :containers="knownContainers"
      @saved="onIngressSaved"
      @credentials="focusApiCredentials"
    />

    <!-- TAB 3: TCP CLIENT ACCESS HELPER                          -->
    <!-- ======================================================== -->
    <div v-if="activeTab === 'tcp'" class="space-y-5">
      <!-- Architectural Note: Free Tier TCP/UDP Reality, Workarounds & Playit.gg -->
      <div class="cyber-card p-5 border-amber-200 bg-gradient-to-br from-amber-50/70 via-white to-amber-50/30 max-w-3xl space-y-3">
        <div class="flex items-start gap-3">
          <div class="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-600 mt-0.5 shrink-0">
            <Info class="h-5 w-5" />
          </div>
          <div class="space-y-2 text-xs flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-bold text-slate-900 text-sm">Protocol Architecture: Free Tier Limitations & Workarounds</h3>
              <span class="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 border border-amber-300">
                Architectural Note
              </span>
            </div>
            <p class="text-slate-700 leading-relaxed">
              Does arbitrary <strong class="text-slate-900">TCP/UDP</strong> work natively on Cloudflare's Free Tier? 
              <strong class="text-amber-700">No, the command below is a WebSocket encapsulation workaround.</strong>
              Cloudflare edge public proxies listen only on HTTP/HTTPS ports (80/443).
            </p>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div class="p-3 rounded-lg bg-white border border-slate-200 space-y-1.5">
                <div class="text-[11px] font-semibold text-cyan-700 flex items-center gap-1.5">
                  <Terminal class="h-3.5 w-3.5" />
                  <span>The `cloudflared access tcp` Workaround</span>
                </div>
                <p class="text-[11px] text-slate-600 leading-normal">
                  Wraps raw TCP into a WebSocket stream over port 443 through Cloudflare edge.
                  <strong class="text-slate-700 block mt-1">Requirement:</strong> The client machine must run <code class="text-cyan-700 font-mono">cloudflared access tcp</code> locally. Excellent for personal SSH, RDP, and DB admin.
                </p>
              </div>

              <div class="p-3 rounded-lg bg-white border border-slate-200 space-y-1.5">
                <div class="text-[11px] font-semibold text-rose-700 flex items-center gap-1.5">
                  <Gamepad2 class="h-3.5 w-3.5" />
                  <span>Gaming & Raw UDP (Minecraft, Rust, Palworld)</span>
                </div>
                <p class="text-[11px] text-slate-600 leading-normal">
                  Standard game clients cannot connect to Cloudflare Free tunnels without client-side software. Raw public TCP/UDP requires <strong class="text-slate-700">Cloudflare Spectrum</strong> (Enterprise/paid).
                </p>
              </div>
            </div>

            <div class="p-3 rounded-lg bg-indigo-50/70 border border-indigo-200 text-[11px] text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 mt-1">
              <div class="flex items-center gap-2">
                <Gamepad2 class="h-4 w-4 text-indigo-600 shrink-0" />
                <span>
                  <strong>Need public game hosting without player software?</strong>
                  Use <strong class="text-indigo-700">Playit.gg</strong> (Anycast public TCP/UDP) or invite friends to your private <strong class="text-purple-700">Tailscale</strong> network.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="cyber-card p-5 space-y-4 max-w-3xl">
        <div class="border-b border-slate-200 pb-3">
          <h2 class="text-base font-bold text-slate-900 flex items-center gap-2">
            <Terminal class="h-4 w-4 text-cyan-600" />
            <span>TCP Client Access Helper (SSH, RDP, Databases)</span>
          </h2>
          <p class="text-xs text-slate-600 mt-1">
            To connect to non-HTTP services routed through Cloudflare Access, run the generated
            <code class="text-cyan-700">cloudflared access tcp</code> command on your local client computer (laptop or desktop).
          </p>
        </div>

        <div class="grid gap-4 md:grid-cols-2">
          <div>
            <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              Cloudflare Hostname (--hostname)
            </label>
            <input
              v-model="tcpForm.hostname"
              type="text"
              placeholder="ssh.example.com or db.example.com"
              class="cyber-input text-xs font-mono"
              @input="tcpError = ''"
            />
          </div>

          <div>
            <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              Local Client Binding (--url)
            </label>
            <input
              v-model="tcpForm.local_url"
              type="text"
              placeholder="localhost:2222 or 127.0.0.1:5432"
              class="cyber-input text-xs font-mono"
              @input="tcpError = ''"
            />
          </div>

          <div class="col-span-full">
            <label class="mb-1.5 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              Execution Mode
            </label>
            <div class="flex flex-wrap gap-4 text-xs font-mono">
              <label class="flex items-center gap-2 cursor-pointer">
                <input type="radio" v-model="tcpForm.mode" value="foreground" class="accent-indigo-600" />
                <span>Foreground (Interactive shell)</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input type="radio" v-model="tcpForm.mode" value="nohup" class="accent-indigo-600" />
                <span>Nohup (Background process)</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input type="radio" v-model="tcpForm.mode" value="systemd" class="accent-indigo-600" />
                <span>Systemd (Persistent service unit)</span>
              </label>
            </div>
          </div>
        </div>

        <div v-if="tcpError" role="alert" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertCircle class="h-4 w-4 text-amber-700 shrink-0" />
          <span>{{ tcpError }}</span>
        </div>

        <div class="pt-1">
          <button @click="generateTcpCommand" :disabled="tcpGenerating" class="cyber-btn text-xs">
            {{ tcpGenerating ? 'Generating…' : 'Generate Client Command' }}
          </button>
        </div>

        <!-- Output Code Box -->
        <div v-if="generatedTcpCmd" class="mt-4 rounded-xl border border-cyan-200 bg-slate-50 p-4 relative">
          <div class="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 text-[11px] text-slate-600 font-mono">
            <span>Run on your client machine:</span>
            <button
              @click="copyText('tcp', generatedTcpCmd)"
              class="cyber-btn-sm text-xs"
            >
              <Check v-if="copiedKey === 'tcp'" class="h-3 w-3 text-emerald-600 mr-1" />
              <Copy v-else class="h-3 w-3 mr-1" />
              <span>{{ copiedKey === 'tcp' ? 'Copied' : 'Copy' }}</span>
            </button>
          </div>
          <pre class="font-mono text-xs text-cyan-800 whitespace-pre-wrap leading-relaxed">{{ generatedTcpCmd }}</pre>
        </div>
      </div>
    </div>

    <!-- ======================================================== -->
    <!-- TAB 4: CLOUDFLARE API & REMOTE EDGE                      -->
    <!-- ======================================================== -->
    <div v-if="activeTab === 'api'" class="space-y-5">
      <div class="cyber-card p-5 space-y-4 max-w-3xl">
        <div class="border-b border-slate-200 pb-3">
          <h2 class="text-base font-bold text-slate-900 flex items-center gap-2">
            <KeyRound class="h-4 w-4 text-cyan-600" />
            <span>Cloudflare v4 REST API Integration</span>
          </h2>
          <p class="text-xs text-slate-600 mt-1">
            Connect your Cloudflare API Token to query remote tunnel edge status, active edge connectors, and verify DNS records.
          </p>
        </div>

        <!-- Cloudflare API Credentials -->
        <div class="space-y-4">
          <p class="text-xs text-slate-600">
            The connector token runs the cloudflared daemon (Argo Tunnel). Publishing Cloudflare-managed routes from DockTun requires a separate API token with account <strong>Cloudflare Tunnel Edit/Write</strong> and zone <strong>DNS Edit</strong> permissions; a DNS-only zone token cannot publish routes. Zone Read is <strong>not required</strong> if you enter the Zone ID below. Account ID is detected from a connector token when available.
          </p>
          <div class="grid gap-4 md:grid-cols-2">
            <div class="col-span-full">
              <div class="flex items-center justify-between mb-1">
                <label for="cloudflare-api-token" class="block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                  Cloudflare API Token
                </label>
                <span v-if="cfApiHasToken" class="text-[10px] text-emerald-600 font-mono flex items-center gap-1">
                  <CheckCircle2 class="h-3 w-3" />
                  Saved API token ({{ cfApiMaskedToken }})
                </span>
              </div>
              <input
                id="cloudflare-api-token"
                v-model="cfApiToken"
                type="password"
                :placeholder="cfApiHasToken ? 'Configured: ' + cfApiMaskedToken + ' (enter new value to override)' : 'Bearer Token with Cloudflare Tunnel & DNS permissions'"
                class="cyber-input text-xs font-mono"
                @input="cfApiError = ''"
              />
            </div>

            <div>
              <label for="cloudflare-account-id" class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                Cloudflare Account ID
              </label>
              <input
                id="cloudflare-account-id"
                v-model="cfAccountId"
                type="text"
                placeholder="e.g. 7a8b9c..."
                class="cyber-input text-xs font-mono"
              />
            </div>

            <div>
              <label for="cloudflare-zone-id" class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                Cloudflare Zone ID (avoids Zone Read)
              </label>
              <input
                id="cloudflare-zone-id" aria-describedby="zone-id-help"
                v-model="cfZoneId"
                type="text"
                placeholder="Domain Overview → API → Zone ID"
                class="cyber-input text-xs font-mono"
              />
              <p id="zone-id-help" class="mt-1.5 text-[11px] text-slate-600">Enter the domain’s Zone ID from Cloudflare → your domain → Overview → API. <strong>Entering your Zone ID allows you to safely omit Zone Read permissions from your API token!</strong> DNS Edit/Write is still required to create CNAME records.</p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 pt-1">
            <button
              @click="saveCfApiCredentials"
              :disabled="cfApiLoading"
              class="cyber-btn text-xs flex items-center gap-1.5"
            >
              <RefreshCw v-if="cfApiLoading" class="h-3.5 w-3.5 animate-spin" />
              <span>{{ cfApiLoading ? 'Saving…' : 'Save & Query Cloudflare API' }}</span>
            </button>
            <button
              v-if="cfApiHasToken || cfApiToken"
              @click="fetchRemoteTunnelInfo"
              :disabled="cfApiLoading"
              class="cyber-btn-secondary text-xs text-slate-700 flex items-center gap-1.5"
            >
              <RefreshCw class="h-3 w-3" :class="cfApiLoading ? 'animate-spin' : ''" />
              <span>Query Remote Status</span>
            </button>
            <span v-if="cfApiSuccess" class="text-xs text-emerald-600 font-medium flex items-center gap-1">
              <CheckCircle2 class="h-3.5 w-3.5" /> Credentials saved!
            </span>
          </div>

          <div v-if="cfApiError" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 font-mono flex items-center justify-between gap-2">
            <span>{{ cfApiError }}</span>
            <button type="button" class="text-red-700 hover:text-red-900 px-1" aria-label="Dismiss error" @click="cfApiError = ''">&times;</button>
          </div>
        </div>

        <div v-if="!cfApiToken && !cfApiHasToken" class="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertCircle class="h-4 w-4 text-amber-700 shrink-0" />
          <span>Save a Cloudflare API token above to enable automated DNS sync, wildcard creation, and Zero Trust Access management.</span>
        </div>

        <!-- Automated DNS Management Actions Card -->
        <div class="rounded-xl border border-cyan-200 bg-cyan-50/30 p-4 space-y-3">
          <div class="flex items-center gap-2">
            <Zap class="h-4 w-4 text-cyan-600" />
            <h3 class="text-xs font-bold uppercase tracking-wider text-cyan-800">Automated DNS Route Management</h3>
          </div>
          <p class="text-xs text-slate-600">
            DockTun automatically uses your API Token to create or update Cloudflare CNAME records (<code class="text-cyan-700 font-mono">{{ tunnelId || 'tunnel-id' }}.cfargotunnel.com</code>) whenever you expose containers or save ingress routes.
          </p>

          <div class="flex flex-wrap items-center gap-3 pt-1">
            <button
              @click="syncAllDnsRoutes(false)"
              :disabled="syncLoading || (!cfApiToken && !cfApiHasToken)"
              class="cyber-btn-secondary text-xs flex items-center gap-1.5 text-cyan-800 border-cyan-300 bg-white hover:bg-cyan-50 disabled:opacity-50"
              title="Verify and update DNS records for all configured ingress routes"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="syncLoading ? 'animate-spin' : ''" />
              <span>{{ syncLoading ? 'Syncing DNS…' : 'Sync All Ingress Routes' }}</span>
            </button>

            <button
              @click="syncAllDnsRoutes(true)"
              :disabled="syncLoading || (!cfApiToken && !cfApiHasToken)"
              class="cyber-btn-secondary text-xs flex items-center gap-1.5 text-amber-800 border-amber-300 bg-white hover:bg-amber-50 disabled:opacity-50"
              title="Purge conflicting old DNS records from other tunnels and recreate fresh CNAMEs"
            >
              <RotateCcw class="h-3.5 w-3.5 text-amber-600" />
              <span>Force Overwrite & Purge Old Records</span>
            </button>
          </div>

          <!-- DNS Record Conflict Inspector & Overwrite Tool -->
          <div class="pt-3 border-t border-cyan-200 space-y-3">
            <div class="text-[11px] font-semibold text-slate-800 flex items-center gap-1.5">
              <Search class="h-3.5 w-3.5 text-cyan-600" />
              <span>Subdomain DNS Record Inspector & Conflict Resolver:</span>
            </div>
            <p class="text-[11px] text-slate-600">
              Check live Cloudflare DNS records for any subdomain (e.g. <code class="font-mono text-cyan-700">mediastorm.domain.com</code>). If an old tunnel or previous record still holds the hostname, you can purge it and route to this DockTun tunnel in 1 click.
            </p>

            <div class="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                v-model="dnsInspectHost"
                type="text"
                placeholder="e.g. mediastorm.yourdomain.com"
                class="cyber-input text-xs font-mono max-w-sm flex-1"
                @input="dnsInspectError = ''"
                @keyup.enter="inspectDnsRecord"
              />
              <button
                @click="inspectDnsRecord"
                :disabled="dnsInspectLoading || !dnsInspectHost.trim()"
                class="cyber-btn-secondary text-xs flex items-center gap-1.5 text-cyan-800 border-cyan-300 bg-white hover:bg-cyan-50 disabled:opacity-50"
              >
                <Search class="h-3.5 w-3.5" :class="dnsInspectLoading ? 'animate-spin' : ''" />
                <span>{{ dnsInspectLoading ? 'Checking…' : 'Inspect DNS' }}</span>
              </button>
            </div>

            <div v-if="dnsInspectError" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
              <span>{{ dnsInspectError }}</span>
              <button type="button" class="text-red-700 hover:text-red-900 px-1" aria-label="Dismiss error" @click="dnsInspectError = ''">&times;</button>
            </div>

            <div v-if="dnsInspectSuccess" role="status" class="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
              <span>{{ dnsInspectSuccess }}</span>
              <button type="button" class="text-emerald-700 hover:text-emerald-900 px-1" aria-label="Dismiss message" @click="dnsInspectSuccess = ''">&times;</button>
            </div>

            <!-- Inspection Result Card -->
            <div
              v-if="dnsInspectResult"
              class="rounded-lg border p-3 text-xs font-mono space-y-2.5 transition"
              :class="dnsInspectResult.is_configured_correct ? 'border-emerald-200 bg-emerald-50/40' : dnsInspectResult.has_conflict ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50'"
            >
              <div class="flex items-center justify-between">
                <span class="font-bold text-slate-800">{{ dnsInspectResult.clean_host }}</span>
                <span
                  class="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                  :class="dnsInspectResult.is_configured_correct ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : dnsInspectResult.has_conflict ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-slate-200 text-slate-700'"
                >
                  {{ dnsInspectResult.is_configured_correct ? 'Active on This Tunnel' : dnsInspectResult.has_conflict ? 'Conflict Detected' : 'No Record Found' }}
                </span>
              </div>

              <div class="space-y-1 text-[11px] text-slate-600">
                <div class="flex items-center gap-2">
                  <span class="text-slate-500">Expected DockTun Target:</span>
                  <span class="font-bold text-indigo-700">{{ dnsInspectResult.expected_target }}</span>
                </div>
                <div v-if="dnsInspectResult.conflict_details" class="text-amber-800 font-medium">
                  Status: {{ dnsInspectResult.conflict_details }}
                </div>
              </div>

              <!-- Found Records in Cloudflare -->
              <div v-if="dnsInspectResult.records?.length > 0" class="pt-1 border-t border-slate-200/60 space-y-1">
                <div class="text-[10px] uppercase font-semibold text-slate-500">Records currently in Cloudflare zone:</div>
                <div
                  v-for="rec in dnsInspectResult.records"
                  :key="rec.id"
                  class="flex items-center justify-between p-1.5 rounded bg-white/80 border border-slate-200 text-[11px]"
                >
                  <div>
                    <span class="px-1 py-0.2 rounded font-bold text-[9px] bg-slate-100 text-slate-700 mr-2">{{ rec.type }}</span>
                    <span class="text-slate-900 font-bold mr-1">{{ rec.name }}</span>
                    <span class="text-slate-500">&rarr;</span>
                    <span class="text-slate-700 ml-1 font-mono">{{ rec.content }}</span>
                  </div>
                  <span class="text-[10px] text-slate-500">{{ rec.proxied ? 'Proxied' : 'DNS Only' }}</span>
                </div>
              </div>

              <!-- Overwrite / Replace Action Button -->
              <div class="pt-2 flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] text-slate-600">
                  {{ dnsInspectResult.is_configured_correct ? 'Everything is correctly routed to this tunnel.' : 'Replace existing record with this DockTun tunnel?' }}
                </span>
                <div v-if="!dnsInspectResult.is_configured_correct" class="flex items-center gap-2">
                  <button
                    v-if="confirmReplaceDns"
                    type="button"
                    @click="confirmReplaceDns = false"
                    :disabled="dnsReplaceLoading"
                    class="cyber-btn-secondary text-xs font-sans"
                  >
                    Cancel
                  </button>
                  <button
                    @click="forceReplaceDnsRecord"
                    :disabled="dnsReplaceLoading"
                    class="cyber-btn text-xs flex items-center gap-1.5 font-sans"
                    :class="confirmReplaceDns ? 'bg-rose-600 hover:bg-rose-700' : ''"
                  >
                    <RotateCcw class="h-3 w-3" :class="dnsReplaceLoading ? 'animate-spin' : ''" />
                    <span>{{ dnsReplaceLoading ? 'Replacing…' : confirmReplaceDns ? 'Confirm Delete & Route' : 'Delete Old Record & Route to DockTun' }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Wildcard Route Creator -->
          <div class="pt-3 border-t border-cyan-200 space-y-2">
            <div class="text-[11px] font-semibold text-slate-700">
              1-Click Wildcard Route (*.yourdomain.com):
            </div>
            <p class="text-[11px] text-slate-600">
              Creates a wildcard CNAME in Cloudflare DNS so any subdomain you ever add routes to this tunnel automatically with zero configuration.
            </p>
            <div class="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <input
                v-model="wildcardDomainInput"
                type="text"
                placeholder="e.g. yourdomain.com"
                class="cyber-input text-xs font-mono max-w-xs"
                @input="wildcardError = ''; wildcardSuccess = ''"
              />
              <button
                @click="createWildcardRoute"
                :disabled="wildcardLoading || (!cfApiToken && !cfApiHasToken) || !wildcardDomainInput.trim()"
                class="cyber-btn-secondary text-xs flex items-center gap-1.5 text-emerald-700 border-emerald-300 bg-white hover:bg-emerald-50 disabled:opacity-50"
              >
                <CheckCircle2 class="h-3.5 w-3.5" :class="wildcardLoading ? 'animate-spin' : ''" />
                <span>{{ wildcardLoading ? 'Creating…' : 'Create Wildcard DNS (*.domain)' }}</span>
              </button>
            </div>
            <p v-if="wildcardError" role="alert" class="text-xs text-red-700">{{ wildcardError }}</p>
            <p v-if="wildcardSuccess" role="status" class="text-xs text-emerald-700">{{ wildcardSuccess }}</p>
          </div>
        </div>

        <!-- Remote Tunnel Details from Cloudflare API -->
        <div v-if="cfRemoteTunnel" class="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 font-mono text-xs">
          <div class="flex items-center justify-between border-b border-slate-200 pb-2">
            <span class="text-slate-600 font-bold uppercase text-[10px]">Cloudflare Edge Status:</span>
            <span class="rounded bg-emerald-500/20 text-emerald-700 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-bold">
              {{ cfRemoteTunnel.status || 'HEALTHY' }}
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div><span class="text-slate-500">Name:</span> <span class="text-slate-800">{{ cfRemoteTunnel.name }}</span></div>
            <div><span class="text-slate-500">Created:</span> <span class="text-slate-800">{{ cfRemoteTunnel.created_at?.slice(0, 10) }}</span></div>
            <div><span class="text-slate-500">Remote Connections:</span> <span class="text-cyan-600 font-bold">{{ cfRemoteTunnel.connections?.length || 0 }}</span></div>
            <div><span class="text-slate-500">Remote Client:</span> <span class="text-slate-700">{{ cfRemoteTunnel.remote_config ? 'Remote Managed' : 'Local Config Managed' }}</span></div>
          </div>

          <!-- Active Remote Edge Connectors Table -->
          <div v-if="cfRemoteTunnel.connections && cfRemoteTunnel.connections.length" class="space-y-1.5 pt-2">
            <div class="text-[10px] uppercase font-bold text-slate-600">Active Edge Colo Nodes:</div>
            <div
              v-for="(conn, idx) in cfRemoteTunnel.connections"
              :key="idx"
              class="flex items-center justify-between rounded bg-white/80 p-2 text-[11px]"
            >
              <div class="flex items-center gap-2">
                <span class="h-2 w-2 rounded-full bg-emerald-500"></span>
                <span class="text-slate-700 font-bold">{{ conn.colo_name }}</span>
                <span class="text-slate-500 font-mono">({{ conn.origin_ip }})</span>
              </div>
              <span class="text-slate-600 text-[10px]">{{ conn.client_version || 'cloudflared' }}</span>
            </div>
          </div>
        </div>

        <!-- Zero Trust Access Applications Card -->
        <div class="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <ShieldCheck class="h-4 w-4 text-indigo-600" />
              <h3 class="text-xs font-bold uppercase tracking-wider text-indigo-800">
                Cloudflare Zero Trust Access (Optional Protection Wall)
              </h3>
            </div>
            <button
              @click="fetchAccessApps"
              :disabled="loadingAccessApps || (!cfApiToken && !cfApiHasToken)"
              class="cyber-btn-secondary text-[11px] py-1 px-2 text-slate-700 flex items-center gap-1"
            >
              <RefreshCw class="h-3 w-3" :class="loadingAccessApps ? 'animate-spin' : ''" />
              <span>Refresh Apps</span>
            </button>
          </div>
          <p class="text-xs text-slate-600">
            Zero Trust Access intercepts requests at Cloudflare edge with an authentication wall (Email PIN / SSO) before allowing traffic to your containers. It is entirely <strong class="text-slate-700">optional per route</strong> and disabled by default.
          </p>

          <div v-if="accessAppsError" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
            <span>{{ accessAppsError }}</span>
            <button type="button" class="cyber-btn-secondary text-[11px]" @click="fetchAccessApps">Retry</button>
          </div>

          <!-- Active Zero Trust Applications List -->
          <div v-if="loadingAccessApps && !accessApps.length" role="status" class="flex items-center gap-2 py-2 text-xs text-slate-600">
            <RefreshCw class="h-3.5 w-3.5 animate-spin text-indigo-600" />
            <span>Loading Zero Trust Access applications…</span>
          </div>
          <div v-else-if="accessApps.length" class="space-y-2 pt-1">
            <div class="text-[10px] uppercase font-bold text-slate-600">Protected Hostnames:</div>
            <div
              v-for="app in accessApps"
              :key="app.id"
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs font-mono"
            >
              <div class="flex items-center gap-2">
                <ShieldCheck class="h-4 w-4 text-emerald-600 shrink-0" />
                <div>
                  <div class="text-slate-800 font-semibold">{{ app.domain }}</div>
                  <div class="text-[10px] text-slate-500">{{ app.name }} &bull; Session: {{ app.session_duration }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <span class="rounded bg-indigo-500/10 border border-indigo-200 text-indigo-700 px-2 py-0.5 text-[10px]">
                  ACTIVE
                </span>
                <template v-if="confirmDeleteAccessId === app.id">
                  <button
                    @click="confirmDeleteAccessId = null"
                    class="cyber-btn-secondary !py-1 !px-2 text-[11px] font-sans"
                  >
                    Cancel
                  </button>
                  <button
                    @click="deleteAccessApp(app.id, app.domain)"
                    class="cyber-btn-danger !py-1 !px-2 text-[11px] font-sans"
                  >
                    Confirm Remove
                  </button>
                </template>
                <button
                  v-else
                  @click="deleteAccessApp(app.id, app.domain)"
                  class="cyber-btn-danger !py-1 !px-2 text-xs"
                  title="Remove Zero Trust protection"
                  aria-label="Remove Zero Trust protection"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
          <div v-else-if="!loadingAccessApps && (cfApiToken || cfApiHasToken)" class="rounded-lg border border-dashed border-slate-200 bg-white/70 p-3 text-[11px] text-slate-600">
            No routes currently protected by Zero Trust Access. Enable protection on individual container routes or add one below.
          </div>

          <!-- Add / Protect New Hostname Form -->
          <div class="pt-3 border-t border-indigo-200 space-y-3">
            <div class="text-[11px] font-semibold text-slate-700 flex items-center justify-between">
              <span>Protect Route with Zero Trust Wall:</span>
              <span class="text-[10px] text-indigo-600 font-mono">Edge Authentication Policy</span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div>
                <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">Target Hostname</label>
                <input
                  v-model="newAccessAppHost"
                  type="text"
                  placeholder="app.yourdomain.com"
                  class="cyber-input text-xs font-mono w-full"
                  @input="accessAppError = ''"
                />
              </div>

              <div>
                <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">Authentication Method</label>
                <select v-model="newAccessAppAuthType" class="cyber-input text-xs w-full" @change="accessAppError = ''">
                  <option value="email">Email OTP PIN (Specific Users)</option>
                  <option value="domain">Corporate / Domain Whitelist</option>
                  <option value="everyone">Any Authenticated User / Everyone</option>
                  <option value="ip">IP / CIDR Network Whitelist</option>
                  <option value="bypass_ip">IP / CIDR Bypass (No Prompt)</option>
                </select>
              </div>

              <div>
                <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">Session Timeout</label>
                <select v-model="newAccessAppSession" class="cyber-input text-xs w-full">
                  <option value="15m">15 Minutes</option>
                  <option value="1h">1 Hour</option>
                  <option value="24h">24 Hours (Default)</option>
                  <option value="7d">7 Days</option>
                  <option value="30d">30 Days</option>
                </select>
              </div>
            </div>

            <!-- Dynamic Input based on Auth Type -->
            <div v-if="newAccessAppAuthType !== 'everyone'">
              <label class="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                <span v-if="newAccessAppAuthType === 'email'">Allowed Email Addresses (Comma-separated)</span>
                <span v-else-if="newAccessAppAuthType === 'domain'">Allowed Email Domains (e.g. mycompany.com)</span>
                <span v-else-if="newAccessAppAuthType === 'ip'">Allowed Client IP / CIDRs</span>
                <span v-else-if="newAccessAppAuthType === 'bypass_ip'">Bypass Client IP / CIDRs (Unauthenticated)</span>
              </label>
              <input
                v-model="newAccessAppEmails"
                type="text"
                :placeholder="
                  newAccessAppAuthType === 'email' ? 'admin@example.com, developer@company.com' :
                  newAccessAppAuthType === 'domain' ? 'company.com, myfamily.org' :
                  newAccessAppAuthType === 'ip' ? '192.168.1.0/24, 73.120.45.6/32' :
                  '73.120.45.6/32, 10.0.0.0/8'
                "
                class="cyber-input text-xs font-mono w-full"
                @input="accessAppError = ''"
              />
            </div>
            <div v-else class="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg p-2.5">
              All users who successfully log in using any Identity Provider (IdP) configured in your Cloudflare Zero Trust dashboard will be granted access.
            </div>

            <div v-if="accessAppError" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
              {{ accessAppError }}
            </div>
            <div v-if="accessAppSuccess" role="status" class="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              {{ accessAppSuccess }}
            </div>

            <button
              @click="createAccessApp"
              :disabled="creatingAccessApp || !newAccessAppHost.trim() || (!cfApiToken && !cfApiHasToken)"
              class="cyber-btn text-xs flex items-center gap-1.5"
            >
              <ShieldCheck class="h-3.5 w-3.5" :class="creatingAccessApp ? 'animate-spin' : ''" />
              <span>{{ creatingAccessApp ? 'Applying Zero Trust…' : 'Apply Zero Trust Wall' }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ======================================================== -->
    <!-- TAB 5: CONFIG BACKUPS                                    -->
    <!-- ======================================================== -->
    <div v-if="activeTab === 'backups'" class="space-y-4">
      <div v-if="connectorPresent" class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center gap-2">
        <AlertCircle class="h-4 w-4 text-amber-700 shrink-0" />
        <span>These are local YAML snapshots. They do not represent this Cloudflare-managed tunnel’s configuration.</span>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h2 class="text-base font-bold text-slate-900 flex items-center gap-2">
            <Archive class="h-4 w-4 text-cyan-600" />
            <span>Config Snapshots & Backups</span>
          </h2>
          <p class="text-xs text-slate-600">
            DockTun automatically creates timestamped backups before each write to <code class="text-slate-700">config.yml</code>.
          </p>
        </div>

        <div class="flex items-center gap-2">
          <button
            @click="loadBackups"
            :disabled="backupsLoading"
            class="cyber-btn-secondary text-xs flex items-center gap-1.5"
          >
            <RefreshCw class="h-3 w-3" :class="backupsLoading ? 'animate-spin' : ''" />
            <span>Refresh</span>
          </button>
          <button
            @click="createManualBackup"
            :disabled="backupsLoading"
            class="cyber-btn text-xs flex items-center gap-1.5"
          >
            <Plus class="h-3 w-3" />
            <span>Create Snapshot</span>
          </button>
        </div>
      </div>

      <div v-if="backupsError" role="alert" class="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-center justify-between gap-2">
        <span>{{ backupsError }}</span>
        <button type="button" class="cyber-btn-secondary text-[11px]" @click="loadBackups">Retry</button>
      </div>

      <div v-else-if="backupsLoading && backups.length === 0" role="status" class="cyber-card p-6 flex items-center justify-center gap-2 text-xs text-slate-600">
        <RefreshCw class="h-3.5 w-3.5 animate-spin text-cyan-600" />
        <span>Loading configuration snapshots…</span>
      </div>

      <div v-else-if="backups.length === 0" class="cyber-card p-8 text-center text-xs text-slate-500">
        No configuration backups recorded yet.
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="b in backups"
          :key="b.id"
          class="cyber-card p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
        >
          <div class="flex items-center gap-3">
            <Archive class="h-4 w-4 text-slate-500" />
            <div>
              <div class="font-bold text-slate-800">Backup #{{ b.id }}</div>
              <div class="text-[11px] text-slate-500">{{ b.created_at }}</div>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <template v-if="confirmRestoreBackupId === b.id">
              <button
                @click="confirmRestoreBackupId = null"
                :disabled="saving"
                class="cyber-btn-secondary text-xs font-sans"
              >
                Cancel
              </button>
              <button
                @click="restoreBackup(b)"
                :disabled="saving || connectorPresent"
                class="cyber-btn text-xs font-sans bg-amber-600 hover:bg-amber-700"
              >
                {{ saving ? 'Restoring…' : 'Confirm Overwrite' }}
              </button>
            </template>
            <button
              v-else
              @click="restoreBackup(b)"
              :disabled="saving || connectorPresent"
              class="cyber-btn-sm text-xs text-cyan-700 hover:border-cyan-500"
            >
              Restore Snapshot
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
