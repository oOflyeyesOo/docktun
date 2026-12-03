<script setup lang="ts">
import { ref, watch, onMounted } from 'vue'
import { Layers, FileCode, Save, RotateCcw, Play, Square, Loader2, CheckCircle2, AlertCircle } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

const { apiFetch } = useApi()

interface StackProject {
  id: number
  name: string
  path: string
}

const projects = ref<StackProject[]>([])
const selectedId = ref<number | null>(null)
const activeFile = ref<'compose' | 'env'>('compose')
const content = ref('')
const originalContent = ref('')
const loadingList = ref(true)
const loadingFile = ref(false)
const saving = ref(false)
const actionLoading = ref<string | null>(null)
const statusMessage = ref<{ type: 'success' | 'error'; text: string } | null>(null)

async function fetchProjects() {
  loadingList.value = true
  try {
    const data = await apiFetch<StackProject[]>('/api/projects')
    projects.value = Array.isArray(data) ? data : []
    if (projects.value.length > 0 && !selectedId.value) {
      selectedId.value = projects.value[0].id
    }
  } catch (e: any) {
    statusMessage.value = { type: 'error', text: e.message || 'Failed to load stacks' }
  } finally {
    loadingList.value = false
  }
}

let fileRequestSeq = 0
let saveInFlight = false

async function fetchFile() {
  if (!selectedId.value) return
  const reqId = ++fileRequestSeq
  const targetId = selectedId.value
  const targetFile = activeFile.value
  loadingFile.value = true
  statusMessage.value = null
  try {
    const endpoint = targetFile === 'compose'
      ? `/api/projects/${targetId}/compose`
      : `/api/projects/${targetId}/env`
    const res = await apiFetch<{ content: string }>(endpoint)
    if (reqId !== fileRequestSeq || selectedId.value !== targetId || activeFile.value !== targetFile) return
    content.value = res.content || ''
    originalContent.value = content.value
  } catch (e: any) {
    if (reqId !== fileRequestSeq) return
    content.value = ''
    originalContent.value = ''
    statusMessage.value = { type: 'error', text: e.message || `Failed to load ${targetFile}` }
  } finally {
    if (reqId === fileRequestSeq) {
      loadingFile.value = false
    }
  }
}

async function saveFile() {
  if (!selectedId.value || saveInFlight) return
  const targetId = selectedId.value
  const targetFile = activeFile.value
  const payloadContent = content.value
  saving.value = true
  saveInFlight = true
  statusMessage.value = null
  try {
    const endpoint = targetFile === 'compose'
      ? `/api/projects/${targetId}/compose`
      : `/api/projects/${targetId}/env`
    await apiFetch(endpoint, {
      method: 'PUT',
      body: JSON.stringify({ content: payloadContent }),
    })
    if (selectedId.value === targetId && activeFile.value === targetFile) {
      originalContent.value = payloadContent
    }
    statusMessage.value = {
      type: 'success',
      text: `${targetFile === 'compose' ? 'docker-compose.yml' : '.env'} saved. Restart the stack to apply changes.`,
    }
  } catch (e: any) {
    statusMessage.value = { type: 'error', text: e.message || 'Failed to save file' }
  } finally {
    saving.value = false
    saveInFlight = false
  }
}

async function runStackAction(action: 'up' | 'down' | 'restart') {
  if (!selectedId.value) return
  const targetId = selectedId.value
  actionLoading.value = action
  statusMessage.value = null
  try {
    const res: any = await apiFetch(`/api/projects/${targetId}/${action}`, { method: 'POST' })
    const opId = res?.operation_id
    if (opId) {
      // Poll until the background compose operation finishes
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 1000))
        const out = await apiFetch<{ done: boolean; output?: string[] }>(`/api/projects/${targetId}/output?operation_id=${encodeURIComponent(opId)}`)
        if (out?.done) {
          const lines = Array.isArray(out.output) ? out.output : []
          const errLine = lines.find((l) => l.includes('[ERROR]'))
          if (errLine) {
            statusMessage.value = { type: 'error', text: errLine }
          } else {
            statusMessage.value = {
              type: 'success',
              text: `Stack ${action === 'up' ? 'started' : action === 'down' ? 'stopped' : 'restarted'} successfully.`,
            }
          }
          return
        }
      }
    }
    statusMessage.value = {
      type: 'success',
      text: `Stack ${action === 'up' ? 'start' : action === 'down' ? 'stop' : 'restart'} requested.`,
    }
  } catch (e: any) {
    statusMessage.value = { type: 'error', text: e.message || `Failed to ${action} stack` }
  } finally {
    actionLoading.value = null
  }
}

watch([selectedId, activeFile], () => {
  if (selectedId.value) fetchFile()
})

onMounted(fetchProjects)
</script>

<template>
  <section class="cyber-card space-y-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <Layers class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-slate-900">Stack Configuration</h2>
          <p class="text-xs text-muted">Edit <code class="font-mono text-indigo-600">docker-compose.yml</code> or <code class="font-mono text-indigo-600">.env</code> and restart stack services.</p>
        </div>
      </div>

      <div v-if="projects.length > 0" class="flex flex-wrap items-center gap-2">
        <select
          v-model="selectedId"
          aria-label="Select stack"
          class="cyber-input text-xs font-medium py-1.5 pr-8 min-w-[160px]"
        >
          <option v-for="p in projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>

        <button
          @click="runStackAction('restart')"
          :disabled="!selectedId || !!actionLoading"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs py-1.5 px-3 text-indigo-700 hover:bg-indigo-50"
          title="Restart stack services"
        >
          <Loader2 v-if="actionLoading === 'restart'" class="h-3.5 w-3.5 animate-spin" />
          <RotateCcw v-else class="h-3.5 w-3.5" />
          <span>Restart</span>
        </button>

        <button
          @click="runStackAction('up')"
          :disabled="!selectedId || !!actionLoading"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs py-1.5 px-3 text-emerald-700 hover:bg-emerald-50"
          title="Start stack (compose up -d)"
        >
          <Loader2 v-if="actionLoading === 'up'" class="h-3.5 w-3.5 animate-spin" />
          <Play v-else class="h-3.5 w-3.5" />
          <span>Up</span>
        </button>

        <button
          @click="runStackAction('down')"
          :disabled="!selectedId || !!actionLoading"
          class="cyber-btn-secondary flex items-center gap-1.5 text-xs py-1.5 px-3 text-amber-700 hover:bg-amber-50"
          title="Stop stack (compose down)"
        >
          <Loader2 v-if="actionLoading === 'down'" class="h-3.5 w-3.5 animate-spin" />
          <Square v-else class="h-3.5 w-3.5" />
          <span>Down</span>
        </button>
      </div>
    </div>

    <div v-if="loadingList" class="py-8 text-center text-xs text-slate-500">
      <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-500" />
      Loading stacks...
    </div>

    <div v-else-if="projects.length === 0" class="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center">
      <p class="text-sm font-medium text-slate-700">No Compose stacks registered yet.</p>
      <p class="mt-1 text-xs text-slate-500">Launch a stack from the Containers page to manage its configuration here.</p>
    </div>

    <template v-else>
      <div class="flex items-center justify-between gap-2">
        <div class="inline-flex rounded-lg border border-slate-200 bg-slate-100/70 p-0.5">
          <button
            type="button"
            @click="activeFile = 'compose'"
            class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
            :class="activeFile === 'compose' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
          >
            <FileCode class="h-3.5 w-3.5 text-indigo-600" />
            <span>docker-compose.yml</span>
          </button>
          <button
            type="button"
            @click="activeFile = 'env'"
            class="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
            :class="activeFile === 'env' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
          >
            <FileCode class="h-3.5 w-3.5 text-emerald-600" />
            <span>.env</span>
          </button>
        </div>

        <button
          @click="saveFile"
          :disabled="saving || loadingFile || content === originalContent"
          class="cyber-btn flex items-center gap-1.5 text-xs py-1.5 px-3 disabled:opacity-50"
        >
          <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
          <Save v-else class="h-3.5 w-3.5" />
          <span>{{ saving ? 'Saving...' : 'Save Changes' }}</span>
        </button>
      </div>

      <div v-if="statusMessage" class="flex items-center gap-2 rounded-lg p-3 text-xs" :class="statusMessage.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'">
        <CheckCircle2 v-if="statusMessage.type === 'success'" class="h-4 w-4 shrink-0 text-emerald-600" />
        <AlertCircle v-else class="h-4 w-4 shrink-0 text-rose-600" />
        <span>{{ statusMessage.text }}</span>
      </div>

      <div class="relative">
        <div v-if="loadingFile" class="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/70 backdrop-blur-[1px]">
          <Loader2 class="h-5 w-5 animate-spin text-indigo-600" />
        </div>
        <textarea
          v-model="content"
          rows="14"
          spellcheck="false"
          class="cyber-input w-full font-mono text-xs leading-relaxed bg-slate-950 text-slate-100 border-slate-800 focus:border-indigo-500 p-3.5 rounded-xl"
          :placeholder="activeFile === 'compose' ? 'services:\n  app:\n    image: ...' : 'KEY=VALUE'"
        ></textarea>
      </div>
    </template>
  </section>
</template>
