<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AlertCircle, Archive, CheckCircle2, Download, FolderOpen, Loader2, RefreshCw, Upload, X } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'

const { apiFetch, apiResponse } = useApi()
const projects = ref<any[]>([])
const loading = ref(true)
const downloadingId = ref<number | null>(null)
const busy = ref(false)
const error = ref('')
const message = ref('')
const restore = ref({ name: '', path: '' })
const archive = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await apiFetch<any[]>('/api/projects')
    projects.value = Array.isArray(data) ? data : []
  } catch (e: any) {
    error.value = e.message || 'Could not load projects'
  } finally {
    loading.value = false
  }
}

async function download(project: any) {
  error.value = ''
  message.value = ''
  downloadingId.value = project.id
  try {
    const response = await apiResponse(`/api/projects/${project.id}/backup`)
    if (!response.ok) throw new Error(await response.text())
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${project.name}.tar.gz`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    message.value = `Exported ${project.name}.tar.gz.`
  } catch (e: any) {
    error.value = e.message || 'Could not create project backup'
  } finally {
    downloadingId.value = null
  }
}

async function restoreProject() {
  if (!archive.value || !restore.value.name.trim() || !restore.value.path.trim()) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    const form = new FormData()
    form.append('name', restore.value.name.trim())
    form.append('path', restore.value.path.trim())
    form.append('backup', archive.value)
    await apiFetch('/api/projects/restore', { method: 'POST', body: form })
    message.value = 'Project restored. Review its Compose settings before starting it.'
    restore.value = { name: '', path: '' }
    archive.value = null
    if (fileInput.value) fileInput.value.value = ''
    await load()
  } catch (e: any) {
    error.value = e.message || 'Could not restore project backup'
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="cyber-card space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
          <Archive class="h-5 w-5" />
        </div>
        <div>
          <h2 class="text-base font-semibold text-slate-900">Project Backup &amp; Restore</h2>
          <p class="text-xs text-slate-600">
            Export Compose, environment, and supporting files into a portable archive. Store backups securely as they can contain secrets.
          </p>
        </div>
      </div>
      <button type="button" class="cyber-btn-secondary gap-1.5" :disabled="loading" @click="load">
        <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
        <span>Refresh</span>
      </button>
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

    <div v-if="loading" class="py-6 text-center text-xs text-slate-600">
      <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
      Loading projects…
    </div>

    <div v-else class="space-y-2">
      <div
        v-for="project in projects"
        :key="project.id"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3 hover:border-slate-300 transition"
      >
        <div class="min-w-0 flex-1">
          <p class="truncate text-xs font-semibold text-slate-900">{{ project.name }}</p>
          <p class="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-slate-500">
            <FolderOpen class="h-3 w-3 shrink-0 text-slate-400" />
            <span class="truncate">{{ project.path }}</span>
          </p>
        </div>
        <button
          type="button"
          class="cyber-btn-secondary gap-1.5 text-xs"
          :disabled="downloadingId === project.id"
          @click="download(project)"
        >
          <Loader2 v-if="downloadingId === project.id" class="w-3.5 h-3.5 animate-spin" />
          <Download v-else class="w-3.5 h-3.5" />
          <span>{{ downloadingId === project.id ? 'Exporting…' : 'Export' }}</span>
        </button>
      </div>
      <p v-if="!projects.length" class="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
        No registered projects yet.
      </p>
    </div>

    <form class="space-y-3 border-t border-slate-200 pt-4" @submit.prevent="restoreProject">
      <div>
        <h3 class="text-sm font-semibold text-slate-900">Restore to a new project</h3>
        <p class="text-xs text-slate-600 mt-0.5">Extract a project archive into a new folder and register its stack.</p>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="space-y-1">
          <label for="restore-project-name" class="block text-xs font-medium text-slate-700">New project name</label>
          <input id="restore-project-name" v-model="restore.name" class="cyber-input text-xs" placeholder="my-restored-stack" required />
        </div>
        <div class="space-y-1">
          <label for="restore-project-path" class="block text-xs font-medium text-slate-700">Destination path</label>
          <input id="restore-project-path" v-model="restore.path" class="cyber-input text-xs font-mono" placeholder="/opt/projects/new-project" required />
        </div>
      </div>
      <div class="space-y-1">
        <label for="restore-project-archive" class="block text-xs font-medium text-slate-700">Project archive (.tar.gz)</label>
        <input
          id="restore-project-archive"
          ref="fileInput"
          type="file"
          accept=".gz,.tgz,application/gzip"
          class="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200 cursor-pointer rounded-xl border border-slate-200 p-1.5 bg-slate-50"
          @change="archive = ($event.target as HTMLInputElement).files?.[0] || null"
        />
      </div>
      <button
        type="submit"
        class="cyber-btn w-full gap-1.5"
        :disabled="busy || !archive || !restore.name.trim() || !restore.path.trim()"
      >
        <Loader2 v-if="busy" class="w-3.5 h-3.5 animate-spin" />
        <Upload v-else class="w-3.5 h-3.5" />
        <span>{{ busy ? 'Restoring Project…' : 'Restore Project' }}</span>
      </button>
    </form>
  </section>
</template>
