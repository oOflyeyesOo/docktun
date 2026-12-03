<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCode,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  Undo2,
  X,
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { useClipboardFeedback } from '../composables/useClipboardFeedback'
import { analyzeStackFile } from '../lib/stack-editor.mjs'

const emit = defineEmits<{ 'dirty-change': [dirty: boolean] }>()

const { apiFetch } = useApi()

interface StackProject {
  id: number
  name: string
  path: string
}

const projects = ref<StackProject[]>([])
const selectedId = ref<number | null>(null)
const activeFile = ref<'compose' | 'env'>('compose')
const composeFilename = ref('docker-compose.yml')
const content = ref('')
const originalContent = ref('')
const loadingList = ref(true)
const listError = ref('')
const loadingFile = ref(false)
const fileLoadError = ref(false)
const saving = ref(false)
const actionLoading = ref<string | null>(null)
const statusMessage = ref<{ type: 'success' | 'error'; text: string; suggestRestart?: boolean } | null>(null)
const copiedKey = ref<string | null>(null)

const clipboard = useClipboardFeedback<string>(
  (key) => { copiedKey.value = key },
  (msg) => { statusMessage.value = { type: 'error', text: msg } },
)

const selectedProject = computed(() => projects.value.find((p) => p.id === selectedId.value) || null)
const activeFileLabel = computed(() => (activeFile.value === 'compose' ? composeFilename.value : '.env'))
const isDirty = computed(() => !loadingFile.value && !fileLoadError.value && content.value !== originalContent.value)
const fileStats = computed(() => analyzeStackFile(activeFile.value, content.value))

watch(isDirty, (dirty) => emit('dirty-change', dirty), { immediate: true })

let disposed = false
let fileRequestSeq = 0
let saveInFlight = false

async function fetchProjects() {
  loadingList.value = true
  listError.value = ''
  try {
    const data = await apiFetch<StackProject[]>('/api/projects')
    if (disposed) return
    projects.value = Array.isArray(data) ? data : []
    if (projects.value.length > 0 && (!selectedId.value || !projects.value.some((p) => p.id === selectedId.value))) {
      selectedId.value = projects.value[0].id
    } else if (projects.value.length === 0) {
      selectedId.value = null
      content.value = ''
      originalContent.value = ''
    }
  } catch (e: any) {
    if (disposed) return
    listError.value = e.message || 'Failed to load stacks'
  } finally {
    if (!disposed) loadingList.value = false
  }
}

async function fetchFile() {
  if (!selectedId.value) return
  const reqId = ++fileRequestSeq
  const targetId = selectedId.value
  const targetFile = activeFile.value
  loadingFile.value = true
  fileLoadError.value = false
  statusMessage.value = null
  try {
    const endpoint = targetFile === 'compose'
      ? `/api/projects/${targetId}/compose`
      : `/api/projects/${targetId}/env`
    const res = await apiFetch<{ content: string; filename?: string }>(endpoint)
    if (disposed || reqId !== fileRequestSeq || selectedId.value !== targetId || activeFile.value !== targetFile) return
    if (targetFile === 'compose') {
      composeFilename.value = res.filename || 'docker-compose.yml'
    }
    content.value = res.content || ''
    originalContent.value = content.value
  } catch (e: any) {
    if (disposed || reqId !== fileRequestSeq) return
    content.value = ''
    originalContent.value = ''
    fileLoadError.value = true
    statusMessage.value = { type: 'error', text: e.message || `Failed to load ${targetFile}` }
  } finally {
    if (!disposed && reqId === fileRequestSeq) {
      loadingFile.value = false
    }
  }
}

function confirmDiscardIfDirty(): boolean {
  if (!isDirty.value) return true
  return window.confirm(`You have unsaved edits in ${activeFileLabel.value}. Discard changes and continue?`)
}

function handleProjectSelect(event: Event) {
  const nextId = Number((event.target as HTMLSelectElement).value)
  if (!nextId || nextId === selectedId.value) return
  if (!confirmDiscardIfDirty()) {
    ;(event.target as HTMLSelectElement).value = String(selectedId.value ?? '')
    return
  }
  selectedId.value = nextId
}

function selectFile(file: 'compose' | 'env') {
  if (file === activeFile.value) return
  if (!confirmDiscardIfDirty()) return
  activeFile.value = file
}

function discardChanges() {
  if (!isDirty.value) return
  content.value = originalContent.value
  statusMessage.value = null
}

async function saveFile() {
  if (!selectedId.value || saveInFlight || loadingFile.value || fileLoadError.value || !isDirty.value) return
  const targetId = selectedId.value
  const targetFile = activeFile.value
  const targetFilename = composeFilename.value
  const payloadContent = content.value
  saving.value = true
  saveInFlight = true
  statusMessage.value = null
  try {
    const endpoint = targetFile === 'compose'
      ? `/api/projects/${targetId}/compose`
      : `/api/projects/${targetId}/env`
    const payload = targetFile === 'compose'
      ? { filename: targetFilename, content: payloadContent }
      : { content: payloadContent }
    await apiFetch(endpoint, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
    if (disposed) return
    if (selectedId.value === targetId && activeFile.value === targetFile) {
      originalContent.value = payloadContent
    }
    statusMessage.value = {
      type: 'success',
      text: `${targetFile === 'compose' ? targetFilename : '.env'} saved. Restart the stack to apply changes.`,
      suggestRestart: true,
    }
  } catch (e: any) {
    if (!disposed) {
      statusMessage.value = { type: 'error', text: e.message || 'Failed to save file' }
    }
  } finally {
    if (!disposed) saving.value = false
    saveInFlight = false
  }
}

async function runStackAction(action: 'up' | 'down' | 'restart') {
  if (!selectedId.value || actionLoading.value) return
  const targetId = selectedId.value
  const targetName = selectedProject.value?.name || 'Stack'
  actionLoading.value = action
  statusMessage.value = null
  try {
    const res: any = await apiFetch(`/api/projects/${targetId}/${action}`, { method: 'POST' })
    const opId = res?.operation_id
    if (opId) {
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 1000))
        if (disposed) return
        const out = await apiFetch<{ done: boolean; output?: string[] }>(
          `/api/projects/${targetId}/output?operation_id=${encodeURIComponent(opId)}`
        )
        if (disposed) return
        if (out?.done) {
          const lines = Array.isArray(out.output) ? out.output : []
          const errLine = lines.find((l) => l.includes('[ERROR]'))
          if (errLine) {
            statusMessage.value = { type: 'error', text: errLine }
          } else {
            statusMessage.value = {
              type: 'success',
              text: `${targetName} ${action === 'up' ? 'started' : action === 'down' ? 'stopped' : 'restarted'} successfully.`,
            }
          }
          return
        }
      }
    }
    if (!disposed) {
      statusMessage.value = {
        type: 'success',
        text: `${targetName} ${action === 'up' ? 'start' : action === 'down' ? 'stop' : 'restart'} requested.`,
      }
    }
  } catch (e: any) {
    if (!disposed) {
      statusMessage.value = { type: 'error', text: e.message || `Failed to ${action} stack` }
    }
  } finally {
    if (!disposed) actionLoading.value = null
  }
}

watch([selectedId, activeFile], () => {
  if (selectedId.value) fetchFile()
})

onMounted(fetchProjects)
onUnmounted(() => {
  disposed = true
  emit('dirty-change', false)
})
</script>

<template>
  <section class="cyber-card space-y-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3 min-w-0">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <Layers class="h-5 w-5" />
        </div>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-semibold text-slate-900">Stack Configuration</h2>
            <span
              v-if="isDirty"
              class="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
            >
              <span class="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
              Unsaved changes
            </span>
          </div>
          <p class="text-xs text-slate-600 truncate">
            Edit <code class="font-mono text-indigo-600">{{ composeFilename }}</code> or <code class="font-mono text-indigo-600">.env</code> and restart stack services.
          </p>
        </div>
      </div>

      <div v-if="projects.length > 0" class="flex flex-wrap items-center gap-2">
        <select
          :value="selectedId ?? ''"
          @change="handleProjectSelect"
          aria-label="Select stack"
          class="cyber-input text-xs font-medium py-1.5 pr-8 min-w-[160px] w-auto"
        >
          <option v-for="p in projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>

        <div class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          <button
            type="button"
            @click="runStackAction('up')"
            :disabled="!selectedId || !!actionLoading"
            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-white hover:shadow-sm transition disabled:opacity-50"
            title="Start stack (compose up -d)"
          >
            <Loader2 v-if="actionLoading === 'up'" class="h-3.5 w-3.5 animate-spin" />
            <Play v-else class="h-3.5 w-3.5" />
            <span>Up</span>
          </button>

          <button
            type="button"
            @click="runStackAction('restart')"
            :disabled="!selectedId || !!actionLoading"
            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-white hover:shadow-sm transition disabled:opacity-50"
            title="Restart stack services"
          >
            <Loader2 v-if="actionLoading === 'restart'" class="h-3.5 w-3.5 animate-spin" />
            <RotateCcw v-else class="h-3.5 w-3.5" />
            <span>Restart</span>
          </button>

          <button
            type="button"
            @click="runStackAction('down')"
            :disabled="!selectedId || !!actionLoading"
            class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-amber-700 hover:bg-white hover:shadow-sm transition disabled:opacity-50"
            title="Stop stack (compose down)"
          >
            <Loader2 v-if="actionLoading === 'down'" class="h-3.5 w-3.5 animate-spin" />
            <Square v-else class="h-3.5 w-3.5" />
            <span>Down</span>
          </button>
        </div>

        <button
          type="button"
          @click="fetchProjects"
          :disabled="loadingList"
          class="cyber-btn-secondary px-2.5 py-1.5"
          title="Refresh stack list"
          aria-label="Refresh stack list"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingList }" />
        </button>
      </div>
    </div>

    <div v-if="loadingList" class="py-10 text-center text-xs text-slate-600">
      <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
      Loading registered stacks…
    </div>

    <div
      v-else-if="listError && projects.length === 0"
      role="alert"
      class="rounded-xl border border-rose-200 bg-rose-50 p-5 text-center space-y-3"
    >
      <AlertCircle class="mx-auto h-6 w-6 text-rose-600" />
      <div class="space-y-1">
        <p class="text-sm font-semibold text-rose-900">Unable to load stacks</p>
        <p class="text-xs text-rose-700">{{ listError }}</p>
      </div>
      <button type="button" class="cyber-btn-secondary gap-1.5" @click="fetchProjects">
        <RefreshCw class="h-3.5 w-3.5" />
        Retry
      </button>
    </div>

    <div
      v-else-if="projects.length === 0"
      class="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center"
    >
      <div class="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-500 shadow-sm">
        <Layers class="h-5 w-5" />
      </div>
      <p class="text-sm font-semibold text-slate-800">No Compose stacks registered yet</p>
      <p class="mt-1 mx-auto max-w-md text-xs text-slate-600 leading-relaxed">
        Launch a template or deploy a Compose project from Containers to edit its <code class="font-mono">docker-compose.yml</code> and <code class="font-mono">.env</code> files here.
      </p>
      <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
        <router-link to="/containers?launch=true" class="cyber-btn gap-1.5">
          <Plus class="h-3.5 w-3.5" />
          Launch a Stack
        </router-link>
        <button type="button" class="cyber-btn-secondary gap-1.5" @click="fetchProjects">
          <RefreshCw class="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5" role="tablist" aria-label="Stack files">
            <button
              type="button"
              role="tab"
              :aria-selected="activeFile === 'compose'"
              @click="selectFile('compose')"
              class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
              :class="activeFile === 'compose' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
            >
              <FileCode class="h-3.5 w-3.5 text-indigo-600" />
              <span>{{ composeFilename }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeFile === 'env'"
              @click="selectFile('env')"
              class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
              :class="activeFile === 'env' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
            >
              <FileCode class="h-3.5 w-3.5 text-emerald-600" />
              <span>.env</span>
            </button>
          </div>

          <span
            v-if="selectedProject?.path"
            class="hidden md:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-mono text-slate-600 max-w-xs truncate"
            :title="selectedProject.path"
          >
            <FolderOpen class="h-3 w-3 shrink-0 text-slate-400" />
            <span class="truncate">{{ selectedProject.path }}</span>
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            @click="clipboard.copy('editor', content)"
            :disabled="loadingFile || fileLoadError || !content"
            class="cyber-btn-secondary gap-1.5 text-xs py-1.5 px-2.5"
            title="Copy file contents"
          >
            <Check v-if="copiedKey === 'editor'" class="h-3.5 w-3.5 text-emerald-600" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ copiedKey === 'editor' ? 'Copied' : 'Copy' }}</span>
          </button>

          <button
            v-if="isDirty"
            type="button"
            @click="discardChanges"
            :disabled="saving || loadingFile"
            class="cyber-btn-secondary gap-1.5 text-xs py-1.5 px-2.5 text-slate-700"
            title="Revert unsaved edits"
          >
            <Undo2 class="h-3.5 w-3.5" />
            <span>Discard</span>
          </button>

          <button
            type="button"
            @click="saveFile"
            :disabled="saving || loadingFile || fileLoadError || !isDirty"
            class="cyber-btn gap-1.5 text-xs py-1.5 px-3"
          >
            <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
            <Save v-else class="h-3.5 w-3.5" />
            <span>{{ saving ? 'Saving…' : 'Save Changes' }}</span>
          </button>
        </div>
      </div>

      <div
        v-if="statusMessage"
        :role="statusMessage.type === 'error' ? 'alert' : 'status'"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-xs"
        :class="statusMessage.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'"
      >
        <div class="flex items-center gap-2 min-w-0">
          <CheckCircle2 v-if="statusMessage.type === 'success'" class="h-4 w-4 shrink-0 text-emerald-600" />
          <AlertCircle v-else class="h-4 w-4 shrink-0 text-rose-600" />
          <span class="break-words">{{ statusMessage.text }}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="statusMessage.suggestRestart && !actionLoading"
            type="button"
            @click="runStackAction('restart')"
            class="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/70 transition"
          >
            <RotateCcw class="h-3 w-3" />
            Restart Stack
          </button>
          <button
            v-if="statusMessage.type === 'error' && fileLoadError"
            type="button"
            @click="fetchFile"
            class="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100/70 transition"
          >
            <RefreshCw class="h-3 w-3" />
            Retry
          </button>
          <button
            type="button"
            @click="statusMessage = null"
            class="rounded p-0.5 opacity-70 hover:opacity-100 transition"
            aria-label="Dismiss message"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="relative">
          <div v-if="loadingFile" class="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/75 backdrop-blur-[1px]">
            <div class="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm">
              <Loader2 class="h-4 w-4 animate-spin text-indigo-600" />
              Loading {{ activeFileLabel }}…
            </div>
          </div>
          <textarea
            v-model="content"
            @keydown.ctrl.s.prevent="saveFile"
            @keydown.meta.s.prevent="saveFile"
            :disabled="loadingFile || fileLoadError"
            rows="15"
            spellcheck="false"
            :aria-label="activeFileLabel + ' editor'"
            class="cyber-input w-full font-mono text-xs leading-relaxed bg-slate-950 text-slate-100 border-slate-800 focus:border-indigo-500 p-3.5 rounded-xl disabled:opacity-60"
            :placeholder="activeFile === 'compose' ? 'services:\n  app:\n    image: ...' : 'KEY=VALUE'"
          ></textarea>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
          <div class="flex flex-wrap items-center gap-3">
            <span class="font-mono">{{ fileStats.lineCount }} lines · {{ fileStats.charCount }} chars</span>
            <span v-if="activeFile === 'env'" class="font-mono text-emerald-700">
              {{ fileStats.variableCount }} {{ fileStats.variableCount === 1 ? 'variable' : 'variables' }}
            </span>
            <span
              v-if="activeFile === 'env' && fileStats.invalidLines.length > 0"
              class="inline-flex items-center gap-1 text-amber-700 font-medium"
            >
              <AlertTriangle class="h-3 w-3 shrink-0" />
              Line{{ fileStats.invalidLines.length > 1 ? 's' : '' }} {{ fileStats.invalidLines.slice(0, 4).join(', ') }}{{ fileStats.invalidLines.length > 4 ? '…' : '' }} missing KEY=VALUE format
            </span>
            <span
              v-else-if="activeFile === 'compose' && fileStats.missingServicesKey"
              class="inline-flex items-center gap-1 text-amber-700 font-medium"
            >
              <AlertTriangle class="h-3 w-3 shrink-0" />
              No top-level <code class="font-mono">services:</code> key detected
            </span>
          </div>
          <span class="hidden sm:inline text-slate-500">Tip: Press <kbd class="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Ctrl+S</kbd> to save</span>
        </div>
      </div>
    </template>
  </section>
</template>
