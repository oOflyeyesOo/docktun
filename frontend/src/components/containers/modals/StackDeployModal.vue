<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { Rocket, X } from 'lucide-vue-next'

interface StackDeployPromptData {
  projectId: number
  projectName: string
}

const props = withDefaults(
  defineProps<{
    modal: StackDeployPromptData
    modelValue?: string
  }>(),
  {
    modelValue: 'main',
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', val: string): void
  (e: 'confirm', branch: string): void
  (e: 'close'): void
}>()

const localBranch = ref(props.modelValue || 'main')

watch(
  () => props.modelValue,
  (val) => {
    if (val !== undefined) localBranch.value = val
  }
)

function onInput(val: string) {
  localBranch.value = val
  emit('update:modelValue', val)
}

function handleConfirm() {
  if (!localBranch.value.trim()) return
  emit('confirm', localBranch.value.trim())
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))

let backdropMouseDown = false

function onBackdropMouseDown(e: MouseEvent) {
  backdropMouseDown = e.target === e.currentTarget
}

function onBackdropClick(e: MouseEvent) {
  const selection = window.getSelection()?.toString()
  if (selection && selection.length > 0) {
    backdropMouseDown = false
    return
  }
  if (backdropMouseDown && e.target === e.currentTarget) {
    emit('close')
  }
  backdropMouseDown = false
}
</script>

<template>
  <div
    class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
    @mousedown="onBackdropMouseDown"
    @click="onBackdropClick"
  >
    <div
      class="w-full max-w-md rounded-xl border border-indigo-200 bg-white p-6 shadow-xl space-y-4"
      role="dialog"
      aria-modal="true"
      aria-label="Deploy stack"
      @mousedown.stop
      @mouseup.stop
      @click.stop
    >
      <div class="flex items-start justify-between border-b border-slate-200 pb-3">
        <div class="flex items-center gap-2 text-slate-900 font-bold">
          <Rocket class="h-5 w-5 text-indigo-600" />
          <span>Deploy Stack: <span class="font-mono">{{ modal.projectName }}</span></span>
        </div>
        <button @click="emit('close')" class="text-slate-600 hover:text-slate-800">
          <X class="h-5 w-5" />
        </button>
      </div>

      <div class="space-y-2 text-xs">
        <label class="block font-semibold uppercase tracking-wider text-slate-600">Git Branch, Tag, or Ref</label>
        <input
          :value="localBranch"
          @input="onInput(($event.target as HTMLInputElement).value)"
          class="cyber-input font-mono text-xs"
          placeholder="main"
          @keyup.enter="handleConfirm"
        />
        <p class="text-[11px] text-slate-500">
          DockTun will fetch remote changes, checkout this ref, git pull, and execute <code class="text-cyan-700 font-mono">docker compose up -d --build</code>.
        </p>
      </div>

      <div class="flex items-center justify-end gap-3 pt-2">
        <button @click="emit('close')" class="cyber-btn-secondary text-xs">Cancel</button>
        <button
          @click="handleConfirm"
          :disabled="!localBranch.trim()"
          class="cyber-btn flex items-center gap-1.5 text-xs text-white border-indigo-600 bg-indigo-600 hover:bg-indigo-700 font-bold"
        >
          <Rocket class="h-3.5 w-3.5" />
          <span>Start Deployment</span>
        </button>
      </div>
    </div>
  </div>
</template>
