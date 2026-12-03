<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AlertCircle, CheckCircle2, HardDrive, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { formatBytes } from '../lib/overview-stats.mjs'

const { apiFetch } = useApi()
const backups = ref<any[]>([])
const containers = ref<any[]>([])
const projects = ref<any[]>([])
const volumes = ref<any[]>([])
const recoveryStatus = ref<any>(null)
const error = ref('')
const message = ref('')
const loading = ref(false)
const busy = ref(false)
const passphrase = ref('')
const archive = ref<File | null>(null)
const archiveInput = ref<HTMLInputElement | null>(null)
const selection = ref<any>({ instance: true, projects: [], volumes: [], databases: [], stop_containers: [] })
const database = ref({ container: '', engine: 'postgres', database: '', user: 'postgres' })
const settings = ref<any>({ remote_url: '', retain_count: 14, retain_days: 30, schedule_hours: 0, selection: {} })
const restoreId = ref('')
const restorePass = ref('')
const plan = ref<any>(null)
const mapping = ref<any>({ volumes: {}, projects: {}, databases: [], instance_volume: '' })
const selectedEntries = ref<Record<string, boolean>>({})
let loadedSettings = false

function archivePhaseClass(phase: string) {
  if (phase === 'complete') return 'bg-emerald-100 text-emerald-800'
  if (phase === 'imported') return 'bg-indigo-100 text-indigo-800'
  if (phase === 'failed') return 'bg-rose-100 text-rose-800'
  return 'bg-slate-100 text-slate-700'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    await Promise.allSettled([
      (async () => {
        try { backups.value = await apiFetch<any[]>('/api/recovery/backups') }
        catch (e: any) { error.value = e.message }
      })(),
      (async () => {
        try {
          const data: any = await apiFetch('/api/recovery/inventory')
          containers.value = data.containers || []
          volumes.value = data.volumes || []
          projects.value = data.projects || []
        } catch (e: any) { error.value = e.message }
      })(),
      (async () => {
        try {
          settings.value = await apiFetch('/api/recovery/settings')
          if (!loadedSettings) {
            if (settings.value.selection?.instance || ['projects', 'volumes', 'databases'].some(key => settings.value.selection?.[key]?.length)) {
              selection.value = { ...settings.value.selection }
            }
            loadedSettings = true
          }
        } catch (e: any) { error.value = e.message }
      })(),
      (async () => {
        try { recoveryStatus.value = await apiFetch('/api/recovery/status') }
        catch (e: any) { error.value = e.message }
      })(),
    ])
  } finally {
    loading.value = false
  }
}

function addDatabase() {
  if (!database.value.container || !database.value.database) return
  selection.value.databases.push({ ...database.value })
  database.value = { container: '', engine: 'postgres', database: '', user: 'postgres' }
}

async function backup() {
  busy.value = true
  error.value = ''
  try {
    const result: any = await apiFetch('/api/recovery/backups', {
      method: 'POST',
      body: JSON.stringify({ ...selection.value, passphrase: passphrase.value }),
    })
    passphrase.value = ''
    message.value = 'Backup started. Track operation ' + result.operation_id + '. Keep your recovery key separately.'
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function download(id: string) {
  try {
    const ticket: any = await apiFetch('/api/recovery/' + id + '/download-ticket', { method: 'POST' })
    const link = document.createElement('a')
    link.href = ticket.url
    link.download = 'docktun-recovery.dtrec'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  } catch (e: any) {
    error.value = e.message
  }
}

async function upload() {
  if (!archive.value) return
  busy.value = true
  error.value = ''
  try {
    const result: any = await apiFetch('/api/recovery/import', {
      method: 'POST',
      body: archive.value,
      headers: { 'Content-Type': 'application/octet-stream' },
    })
    restoreId.value = result.id
    message.value = 'Encrypted archive imported. Enter its recovery key to verify contents.'
    archive.value = null
    if (archiveInput.value) archiveInput.value.value = ''
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

function requestMapping() {
  const request: any = { passphrase: restorePass.value, volumes: {}, projects: {}, databases: [], instance_volume: '' }
  for (const entry of plan.value?.manifest?.entries || []) {
    if (!selectedEntries.value[entry.file]) continue
    if (entry.kind === 'instance') request.instance_volume = mapping.value.instance_volume
    if (entry.kind === 'volume') request.volumes[entry.name] = mapping.value.volumes[entry.name]
    if (entry.kind === 'project') request.projects[entry.name] = mapping.value.projects[entry.name]
    if (entry.kind === 'database') {
      const target = mapping.value.databases.find((d: any) => d.entry === entry.file)
      if (target) request.databases.push({ ...target })
    }
  }
  return request
}

async function inspect() {
  busy.value = true
  error.value = ''
  try {
    const result: any = await apiFetch('/api/recovery/' + restoreId.value + '/inspect', {
      method: 'POST',
      body: JSON.stringify(plan.value ? requestMapping() : { passphrase: restorePass.value }),
    })
    if (!plan.value) {
      const suffix = restoreId.value.slice(0, 8)
      mapping.value = { instance_volume: 'docktun-restored-' + suffix, volumes: {}, projects: {}, databases: [] }
      selectedEntries.value = {}
      for (const entry of result.manifest.entries) {
        if (entry.kind === 'volume') mapping.value.volumes[entry.name] = entry.name + '-restored-' + suffix
        if (entry.kind === 'project') mapping.value.projects[entry.name] = '/opt/projects/' + entry.name + '-restored'
        if (entry.kind === 'database') mapping.value.databases.push({ entry: entry.file, container: '', database: entry.database, user: entry.user })
      }
    }
    plan.value = result
    backups.value = await apiFetch<any[]>('/api/recovery/backups')
    message.value = 'Archive decrypted and checksums verified. This does not yet establish a successful application restore.'
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function restore() {
  if (!confirm('Create only the mapped new destinations and restore selected data? Database targets must be empty. Review the plan and retain the encrypted source archive.')) return
  busy.value = true
  error.value = ''
  try {
    const result: any = await apiFetch('/api/recovery/' + restoreId.value + '/restore', {
      method: 'POST',
      body: JSON.stringify(requestMapping()),
    })
    restorePass.value = ''
    message.value = 'Restore started. Inspect operation ' + result.id + ' before starting recovered applications.'
    plan.value = null
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function saveSettings() {
  busy.value = true
  error.value = ''
  try {
    settings.value.selection = { ...selection.value, passphrase: '' }
    await apiFetch('/api/recovery/settings', { method: 'PUT', body: JSON.stringify(settings.value) })
    message.value = 'Schedule, retention and destination saved.'
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function remoteUpload(id: string) {
  busy.value = true
  try {
    await apiFetch('/api/recovery/' + id + '/remote-upload', { method: 'POST' })
    message.value = 'Remote encrypted object uploaded and read-back checksum verified.'
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function remoteFetch(id: string) {
  busy.value = true
  try {
    const item: any = await apiFetch('/api/recovery/' + id + '/remote-fetch', { method: 'POST' })
    restoreId.value = item.id
    plan.value = null
    message.value = 'Remote encrypted archive imported. Verify it with the separately held recovery key.'
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function removeLocal(id: string) {
  if (!confirm('Remove this local encrypted archive? This cannot be undone here. Keep a verified external copy and its recovery key.')) return
  busy.value = true
  try {
    await apiFetch('/api/recovery/' + id, { method: 'DELETE' })
    message.value = 'Local archive removed.'
    await load()
  } catch (e: any) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

function timestamp(value: any) {
  return value?.Valid ? new Date(value.Int64 * 1000).toLocaleString() : 'Pending'
}

async function activate() {
  if (!confirm('Have you reviewed recovered host paths, provider identities and notification destinations? Normal reconciliation will resume after a core restart.')) return
  try {
    const result: any = await apiFetch('/api/recovery/activate', {
      method: 'POST',
      body: JSON.stringify({ confirmed: true }),
    })
    message.value = result.note
  } catch (e: any) {
    error.value = e.message
  }
}

onMounted(load)
</script>

<template>
  <section class="cyber-card space-y-5" aria-label="Encrypted recovery">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <HardDrive class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-slate-900">Encrypted Backup &amp; Recovery</h2>
          <p class="text-xs text-slate-600">
            Project files, consistent database exports, explicitly quiesced volumes, and the DockTun instance.
          </p>
        </div>
      </div>
      <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="loading" @click="load">
        <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
        <span>Refresh</span>
      </button>
    </div>

    <div v-if="recoveryStatus?.review_required" class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs space-y-2">
      <div class="flex items-center gap-2 font-semibold text-amber-900">
        <ShieldCheck class="h-4 w-4 text-amber-700" />
        <span>Recovered instance needs review</span>
      </div>
      <p class="text-amber-800 leading-relaxed">{{ recoveryStatus.note }}</p>
      <button type="button" class="cyber-btn-secondary text-xs" @click="activate">Confirm recovery review</button>
    </div>

    <div v-if="error" role="alert" class="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
      <div class="flex items-center gap-2 min-w-0">
        <AlertCircle class="h-4 w-4 shrink-0 text-rose-600" />
        <span>{{ error }}</span>
      </div>
      <button type="button" @click="error = ''" aria-label="Dismiss error" class="rounded p-0.5 opacity-70 hover:opacity-100">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <div v-if="message" role="status" class="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
      <div class="flex items-center gap-2 min-w-0">
        <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-600" />
        <span>{{ message }}</span>
      </div>
      <button type="button" @click="message = ''" aria-label="Dismiss message" class="rounded p-0.5 opacity-70 hover:opacity-100">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <details class="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
      <summary class="text-sm font-semibold text-slate-900 cursor-pointer select-none">Create an encrypted backup</summary>
      <form class="space-y-4 mt-4" @submit.prevent="backup">
        <label class="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
          <input v-model="selection.instance" type="checkbox" class="mt-0.5" />
          <span>DockTun instance: consistent account database, signing key, and selected configuration</span>
        </label>

        <fieldset class="space-y-1.5">
          <legend class="font-semibold text-xs text-slate-800">Project files (volume data excluded)</legend>
          <div class="grid sm:grid-cols-2 gap-1.5 pt-1">
            <label v-for="project in projects" :key="project.id" class="flex items-center gap-2 text-xs text-slate-700">
              <input v-model="selection.projects" type="checkbox" :value="project.id" />
              <span class="truncate">{{ project.name }}</span>
            </label>
          </div>
          <p v-if="!projects.length" class="text-[11px] text-slate-500">No projects registered.</p>
        </fieldset>

        <fieldset class="space-y-1.5">
          <legend class="font-semibold text-xs text-slate-800">Named volume snapshots</legend>
          <p class="text-[11px] text-slate-600">
            Every running container writing a selected volume must be explicitly selected for stopping below. Use a database export when downtime is not acceptable.
          </p>
          <div class="grid sm:grid-cols-2 gap-1.5 pt-1 max-h-40 overflow-auto">
            <label v-for="volume in volumes" :key="volume.name" class="flex items-center gap-2 text-xs text-slate-700">
              <input v-model="selection.volumes" type="checkbox" :value="volume.name" />
              <span class="truncate font-mono text-[11px]">{{ volume.name }}</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="space-y-1.5">
          <legend class="font-semibold text-xs text-slate-800">Explicitly stop and resume these volume writers</legend>
          <div class="grid sm:grid-cols-2 gap-1.5 pt-1 max-h-40 overflow-auto">
            <label v-for="container in containers" :key="container.id" class="flex items-center gap-2 text-xs text-slate-700">
              <input v-model="selection.stop_containers" type="checkbox" :value="container.id" />
              <span class="truncate">{{ container.name }} · {{ container.state }}</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          <legend class="px-1 text-xs font-semibold text-slate-800">Consistent database exports</legend>
          <div class="grid sm:grid-cols-2 gap-2">
            <select v-model="database.container" class="cyber-input text-xs">
              <option value="">Select database container</option>
              <option v-for="container in containers" :key="container.id" :value="container.id">{{ container.name }}</option>
            </select>
            <select v-model="database.engine" class="cyber-input text-xs">
              <option>postgres</option>
              <option>mysql</option>
              <option>mariadb</option>
            </select>
            <input v-model="database.database" class="cyber-input text-xs" placeholder="Database name" />
            <input v-model="database.user" class="cyber-input text-xs" placeholder="Authorized database account" />
          </div>
          <button type="button" class="cyber-btn-secondary text-xs" @click="addDatabase">Add database selection</button>
          <p v-for="(entry, index) in selection.databases" :key="index" class="text-xs text-slate-700 flex items-center gap-2">
            <span class="font-mono">{{ entry.engine }} · {{ entry.database }} · {{ entry.user }}</span>
            <button type="button" class="text-rose-600 hover:underline" @click="selection.databases.splice(index, 1)">Remove</button>
          </p>
          <p class="text-[11px] text-slate-500">
            Uses the selected container's existing authorized local database access. Database passwords are not requested or exported as separate credentials.
          </p>
        </fieldset>

        <div class="space-y-1.5">
          <label for="recovery-passphrase" class="block text-xs font-semibold text-slate-800">Separately held recovery passphrase</label>
          <input id="recovery-passphrase" v-model="passphrase" type="password" minlength="12" autocomplete="new-password" placeholder="Minimum 12 characters" class="cyber-input w-full text-xs" />
          <p class="text-[11px] text-amber-800">
            Without this key the archive cannot be recovered. Keep it off the Docker host. Plaintext snapshots exist temporarily inside the protected data directory while encryption runs.
          </p>
        </div>

        <button type="submit" class="cyber-btn gap-1.5" :disabled="busy || passphrase.length < 12">
          <Loader2 v-if="busy" class="h-3.5 w-3.5 animate-spin" />
          <span>Create encrypted backup</span>
        </button>
      </form>
    </details>

    <details class="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
      <summary class="text-sm font-semibold text-slate-900 cursor-pointer select-none">Schedule, retention &amp; remote storage</summary>
      <div class="space-y-3 mt-4">
        <div class="space-y-1">
          <label for="recovery-remote-url" class="block text-xs font-medium text-slate-700">HTTPS/WebDAV collection URL</label>
          <input id="recovery-remote-url" v-model="settings.remote_url" class="cyber-input w-full text-xs" placeholder="https://backup.example/collection" />
        </div>
        <div class="grid sm:grid-cols-3 gap-3">
          <label class="space-y-1 text-xs font-medium text-slate-700">
            <span>Retain at least this many local archives</span>
            <input v-model.number="settings.retain_count" type="number" min="1" max="1000" class="cyber-input w-full text-xs" />
          </label>
          <label class="space-y-1 text-xs font-medium text-slate-700">
            <span>Minimum age before retirement (days)</span>
            <input v-model.number="settings.retain_days" type="number" min="1" max="1000" class="cyber-input w-full text-xs" />
          </label>
          <label class="space-y-1 text-xs font-medium text-slate-700">
            <span>Backup interval (hours; 0 disables)</span>
            <input v-model.number="settings.schedule_hours" type="number" min="0" max="168" class="cyber-input w-full text-xs" />
          </label>
        </div>
        <p class="text-[11px] text-slate-600 leading-relaxed">
          Schedules use the selections above and require a separately mounted <code class="font-mono">DOCKTUN_BACKUP_KEY_FILE</code>. Optional remote authorization comes from <code class="font-mono">DOCKTUN_BACKUP_REMOTE_AUTH_FILE</code>. Remote objects are verified by downloading and hashing them. Local retention preserves the latest restored archive and will not retire an unverified, unuploaded copy. Remote deletion is deliberately separate.
        </p>
        <button type="button" class="cyber-btn-secondary" :disabled="busy" @click="saveSettings">Save settings and selected resources</button>
      </div>
    </details>

    <div class="space-y-2.5">
      <h3 class="text-sm font-semibold text-slate-900">Archive history</h3>
      <article
        v-for="item in backups"
        :key="item.id"
        class="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-1.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" :class="archivePhaseClass(item.phase)">
            {{ item.phase }}
          </span>
          <span class="text-slate-500">{{ new Date(item.created_at * 1000).toLocaleString() }}</span>
        </div>
        <p class="font-mono text-[11px] text-slate-800 break-all">
          {{ item.id }} · {{ formatBytes(item.size) }}
        </p>
        <p class="text-[11px] text-slate-600">
          Decrypted integrity: {{ timestamp(item.integrity_verified_at) }} · Selected restore completed: {{ timestamp(item.restored_at) }} · Remote read-back: {{ timestamp(item.remote_uploaded_at) }}
        </p>
        <p v-if="item.error" class="text-amber-800 font-mono text-[11px]">{{ item.error }}</p>
        <div class="flex flex-wrap gap-2 pt-1">
          <button v-if="['complete', 'imported'].includes(item.phase)" type="button" class="cyber-btn-secondary text-xs" @click="download(item.id)">Download encrypted archive</button>
          <button v-if="['complete', 'imported'].includes(item.phase)" type="button" class="cyber-btn-secondary text-xs" @click="restoreId = item.id; plan = null">Inspect / restore</button>
          <button v-if="settings.remote_url && item.phase === 'complete'" type="button" class="cyber-btn-secondary text-xs" :disabled="busy" @click="remoteUpload(item.id)">Upload &amp; verify remote</button>
          <button v-if="settings.remote_url && item.phase === 'not_local' && item.remote_uploaded_at?.Valid" type="button" class="cyber-btn-secondary text-xs" :disabled="busy" @click="remoteFetch(item.id)">Retrieve remote archive</button>
          <button v-if="['complete', 'imported'].includes(item.phase)" type="button" class="cyber-btn-danger text-xs" :disabled="busy" @click="removeLocal(item.id)">Remove local copy</button>
        </div>
      </article>
      <p v-if="!backups.length && !loading" class="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
        No encrypted recovery archives created or imported yet.
      </p>
    </div>

    <details open class="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
      <summary class="text-sm font-semibold text-slate-900 cursor-pointer select-none">Import and restore</summary>
      <div class="space-y-3 mt-4">
        <div class="flex flex-wrap items-center gap-2">
          <input
            ref="archiveInput"
            type="file"
            accept=".dtrec"
            class="flex-1 min-w-[200px] text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200 cursor-pointer rounded-xl border border-slate-200 p-1.5 bg-white"
            @change="archive = ($event.target as HTMLInputElement).files?.[0] || null"
          />
          <button type="button" class="cyber-btn-secondary text-xs" :disabled="busy || !archive" @click="upload">Import encrypted file</button>
        </div>

        <div class="grid sm:grid-cols-2 gap-3">
          <label class="block space-y-1 text-xs font-medium text-slate-700">
            <span>Archive ID</span>
            <input v-model="restoreId" class="cyber-input w-full text-xs font-mono" placeholder="Paste or select archive ID above" @input="plan = null" />
          </label>
          <label class="block space-y-1 text-xs font-medium text-slate-700">
            <span>Recovery passphrase</span>
            <input v-model="restorePass" type="password" autocomplete="off" placeholder="Minimum 12 characters" class="cyber-input w-full text-xs" />
          </label>
        </div>

        <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="busy || !restoreId || restorePass.length < 12" @click="inspect">
          <Loader2 v-if="busy" class="h-3.5 w-3.5 animate-spin" />
          <span>Verify archive / refresh restore plan</span>
        </button>

        <div v-if="plan" class="space-y-3 pt-2">
          <p class="text-xs text-slate-600">Select objects and new destinations, then refresh the plan before restoring.</p>
          <div v-for="entry in plan.manifest.entries" :key="entry.file" class="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs">
            <label class="flex items-center gap-2 cursor-pointer">
              <input v-model="selectedEntries[entry.file]" type="checkbox" @change="plan.ready = false" />
              <strong class="text-slate-900">{{ entry.kind }} · {{ entry.name }}</strong>
              <span class="font-mono text-[11px] text-slate-500">{{ formatBytes(entry.size) }}</span>
            </label>
            <input v-if="entry.kind === 'instance'" v-model="mapping.instance_volume" class="cyber-input w-full text-xs" placeholder="New instance volume" @input="plan.ready = false" />
            <input v-if="entry.kind === 'volume'" v-model="mapping.volumes[entry.name]" class="cyber-input w-full text-xs" placeholder="New volume" @input="plan.ready = false" />
            <input v-if="entry.kind === 'project'" v-model="mapping.projects[entry.name]" class="cyber-input w-full text-xs font-mono" placeholder="Unused absolute project folder" @input="plan.ready = false" />
            <div v-if="entry.kind === 'database' && mapping.databases.find((d: any) => d.entry === entry.file)" class="space-y-2">
              <select v-model="mapping.databases.find((d: any) => d.entry === entry.file)!.container" class="cyber-input w-full text-xs" @change="plan.ready = false">
                <option value="">Choose explicitly prepared empty database target</option>
                <option v-for="container in containers" :key="container.id" :value="container.id">{{ container.name }}</option>
              </select>
              <input v-model="mapping.databases.find((d: any) => d.entry === entry.file)!.database" class="cyber-input w-full text-xs" placeholder="Empty database name" @input="plan.ready = false" />
              <input v-model="mapping.databases.find((d: any) => d.entry === entry.file)!.user" class="cyber-input w-full text-xs" placeholder="Authorized account" @input="plan.ready = false" />
            </div>
          </div>
          <p v-for="check in plan.checks" :key="check.id" class="text-xs" :class="check.status === 'failed' ? 'text-rose-700' : 'text-emerald-700'">
            {{ check.label }}: {{ check.message }}
          </p>
          <details v-if="plan.instance_compose" class="rounded-lg border border-slate-200 bg-white p-3">
            <summary class="cursor-pointer text-xs font-semibold text-slate-800">Recovery Compose preview</summary>
            <pre class="mt-2 text-[11px] whitespace-pre-wrap overflow-auto bg-slate-950 text-slate-100 p-3 rounded-lg">{{ plan.instance_compose }}</pre>
          </details>
          <p v-for="note in plan.instructions" :key="note" class="text-xs text-amber-800">{{ note }}</p>
          <button type="button" class="cyber-btn" :disabled="busy || !plan.ready" @click="restore">Restore verified selections</button>
        </div>
      </div>
    </details>
  </section>
</template>
