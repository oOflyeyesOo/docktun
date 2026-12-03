<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { Download, Upload, AlertTriangle, CheckCircle2, AlertCircle, X, ShieldAlert, Loader2 } from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { formatBytes } from '../lib/overview-stats.mjs'

const { apiFetch, apiResponse } = useApi()

const downloading = ref(false)
const restoring = ref(false)
const showModal = ref(false)
const restoreFile = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const confirmWarning = ref(false)
const message = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const modalError = ref<string | null>(null)

function handleEscapeKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && showModal.value && !restoring.value) {
    closeRestoreModal()
  }
}

onMounted(() => window.addEventListener('keydown', handleEscapeKey))
onUnmounted(() => window.removeEventListener('keydown', handleEscapeKey))

async function downloadBackup() {
  downloading.value = true
  message.value = null
  try {
    const res = await apiResponse('/api/system/backup/export')
    if (!res.ok) {
      const errText = await res.text()
      throw new Error(errText || 'Failed to download disaster recovery archive')
    }
    const blob = await res.blob()
    const contentDisposition = res.headers.get('Content-Disposition') || ''
    let filename = 'docktun-backup.tar.gz'
    const match = contentDisposition.match(/filename="?([^";]+)"?/)
    if (match && match[1]) {
      filename = match[1]
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    message.value = {
      type: 'success',
      text: `Disaster recovery archive downloaded (${filename}). Store it in a secure offsite location.`,
    }
  } catch (e: any) {
    message.value = { type: 'error', text: e.message || 'Export failed' }
  } finally {
    downloading.value = false
  }
}

function openRestoreModal() {
  showModal.value = true
  confirmWarning.value = false
  restoreFile.value = null
  modalError.value = null
  if (fileInput.value) fileInput.value.value = ''
}

function closeRestoreModal() {
  if (restoring.value) return
  showModal.value = false
  confirmWarning.value = false
  restoreFile.value = null
  modalError.value = null
  if (fileInput.value) fileInput.value.value = ''
}

function onFileSelect(event: Event) {
  const target = event.target as HTMLInputElement
  if (target.files && target.files.length > 0) {
    restoreFile.value = target.files[0]
  } else {
    restoreFile.value = null
  }
}

async function executeRestore() {
  if (!restoreFile.value || !confirmWarning.value) return
  restoring.value = true
  modalError.value = null
  try {
    const formData = new FormData()
    formData.append('backup', restoreFile.value)

    const res = await apiFetch<{ status?: string; message?: string }>('/api/system/backup/restore', {
      method: 'POST',
      body: formData,
    })

    showModal.value = false
    restoreFile.value = null
    if (fileInput.value) fileInput.value.value = ''
    message.value = {
      type: 'success',
      text: res?.message || 'Disaster recovery archive restored successfully. Please reload the dashboard.',
    }
  } catch (e: any) {
    modalError.value = e.message || 'Restore failed'
  } finally {
    restoring.value = false
  }
}
</script>

<template>
  <section class="cyber-card space-y-4">
    <!-- Header -->
    <div class="flex items-center gap-3 border-b border-slate-200 pb-4">
      <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 border border-rose-200/60">
        <ShieldAlert class="h-5 w-5" />
      </div>
      <div>
        <h2 class="text-base font-semibold text-slate-900">Disaster Recovery Archive</h2>
        <p class="text-xs text-slate-600">
          Single-bundle export and restore for full system recovery.
        </p>
      </div>
    </div>

    <p class="text-xs text-slate-600 leading-relaxed">
      Packages the DockTun SQLite database (<code class="font-mono text-indigo-700">app.db</code>),
      Cloudflare tunnel configuration (<code class="font-mono text-indigo-700">/etc/cloudflared</code>),
      and project Compose stacks (<code class="font-mono text-indigo-700">/opt/projects</code>) into a checksum-verified <code class="font-mono text-slate-800">.tar.gz</code> archive.
    </p>

    <!-- Global Notice Message -->
    <div
      v-if="message"
      :role="message.type === 'error' ? 'alert' : 'status'"
      class="flex items-center justify-between gap-2 rounded-lg border p-3 text-xs"
      :class="message.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'"
    >
      <div class="flex items-center gap-2 min-w-0">
        <CheckCircle2 v-if="message.type === 'success'" class="w-4 h-4 text-emerald-600 shrink-0" />
        <AlertCircle v-else class="w-4 h-4 text-rose-600 shrink-0" />
        <span class="break-words">{{ message.text }}</span>
      </div>
      <button type="button" @click="message = null" aria-label="Dismiss notice" class="rounded p-0.5 opacity-70 hover:opacity-100">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <!-- Action Buttons -->
    <div class="flex flex-col sm:flex-row gap-3 pt-1">
      <button
        type="button"
        @click="downloadBackup"
        :disabled="downloading || restoring"
        class="cyber-btn flex-1 gap-2 py-2.5 text-xs"
      >
        <Loader2 v-if="downloading" class="w-3.5 h-3.5 animate-spin" />
        <Download v-else class="w-3.5 h-3.5" />
        <span>{{ downloading ? 'Creating Backup Archive…' : 'Download Disaster Recovery Archive' }}</span>
      </button>

      <button
        type="button"
        @click="openRestoreModal"
        :disabled="downloading || restoring"
        class="cyber-btn-secondary flex-1 gap-2 py-2.5 text-xs"
      >
        <Upload class="w-3.5 h-3.5" />
        <span>Restore from Archive</span>
      </button>
    </div>

    <!-- Restore Upload Modal with Warning Prompt -->
    <div
      v-if="showModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dr-modal-title"
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
      @click.self="closeRestoreModal"
    >
      <div class="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-xl space-y-4">
        <!-- Modal Header -->
        <div class="flex items-center justify-between border-b border-slate-200 pb-3">
          <div id="dr-modal-title" class="flex items-center gap-2 text-rose-700 font-semibold text-sm">
            <AlertTriangle class="w-5 h-5 text-rose-600 shrink-0" />
            <span>Disaster Recovery Restore</span>
          </div>
          <button
            type="button"
            @click="closeRestoreModal"
            :disabled="restoring"
            aria-label="Close modal"
            class="text-slate-400 hover:text-slate-700 transition-colors disabled:opacity-50"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <!-- Warning Prompt -->
        <div class="rounded-xl border border-rose-200 bg-rose-50 p-3.5 space-y-1.5 text-xs">
          <div class="flex items-start gap-2">
            <AlertTriangle class="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <p class="text-rose-900 font-semibold leading-relaxed">
              This operation overwrites and replaces the active SQLite database, Cloudflare tunnel configurations, and Compose stacks on this DockTun instance.
            </p>
          </div>
          <p class="text-[11px] text-rose-800 leading-relaxed pl-6">
            Download a fresh backup before restoring. Any changes made since the archive was created will be permanently replaced.
          </p>
        </div>

        <!-- File Upload Field -->
        <div class="space-y-1.5">
          <label for="dr-file-input" class="block text-xs font-medium text-slate-700">
            Backup Archive (.tar.gz)
          </label>
          <input
            id="dr-file-input"
            ref="fileInput"
            type="file"
            accept=".tar.gz,.tgz,application/gzip,application/x-gzip"
            @change="onFileSelect"
            :disabled="restoring"
            class="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200 cursor-pointer rounded-xl border border-slate-200 p-2 bg-slate-50"
          />
          <p v-if="restoreFile" class="text-[11px] text-slate-600 font-mono">
            Selected: {{ restoreFile.name }} ({{ formatBytes(restoreFile.size) }})
          </p>
        </div>

        <!-- Confirmation Checkbox -->
        <label class="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 select-none cursor-pointer">
          <input
            id="confirm-overwrite"
            type="checkbox"
            v-model="confirmWarning"
            :disabled="restoring"
            class="mt-0.5 h-4 w-4 rounded border-slate-300 accent-rose-600 cursor-pointer"
          />
          <span>
            I understand that this action is irreversible and will overwrite the current system configuration and database.
          </span>
        </label>

        <!-- Error Message in Modal -->
        <div
          v-if="modalError"
          role="alert"
          class="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800 flex items-center gap-2"
        >
          <AlertCircle class="w-4 h-4 text-rose-600 shrink-0" />
          <span class="break-words">{{ modalError }}</span>
        </div>

        <!-- Modal Actions -->
        <div class="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
          <button
            type="button"
            @click="closeRestoreModal"
            :disabled="restoring"
            class="cyber-btn-secondary text-xs px-4 py-2"
          >
            Cancel
          </button>
          <button
            type="button"
            @click="executeRestore"
            :disabled="!restoreFile || !confirmWarning || restoring"
            class="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Loader2 v-if="restoring" class="w-3.5 h-3.5 animate-spin" />
            <Upload v-else class="w-3.5 h-3.5" />
            <span>{{ restoring ? 'Validating & Restoring…' : 'Confirm & Restore' }}</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
