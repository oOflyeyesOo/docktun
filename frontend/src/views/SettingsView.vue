<script setup lang="ts">
import { computed, ref, reactive, watch } from 'vue'
import { KeyRound, CheckCircle2, AlertCircle, Layers, Shield, Activity, HardDrive, Eye, EyeOff, Loader2 } from 'lucide-vue-next'
import UpdateChannel from '../components/UpdateChannel.vue'
import ManagedServices from '../components/ManagedServices.vue'
import StackSettings from '../components/StackSettings.vue'
import SystemDiagnostics from '../components/SystemDiagnostics.vue'
import LocalProxy from '../components/LocalProxy.vue'
import OperationsCenter from '../components/OperationsCenter.vue'
import RecoveryCenter from '../components/RecoveryCenter.vue'
import DisasterRecovery from '../components/DisasterRecovery.vue'
import ProjectBackups from '../components/ProjectBackups.vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { useApi } from '../composables/useApi'

const { apiFetch } = useApi()
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

type SettingsTab = 'stacks' | 'general' | 'updates' | 'backups'
const validTabs: SettingsTab[] = ['stacks', 'general', 'updates', 'backups']

const initialTab = validTabs.includes(route.query.tab as SettingsTab)
  ? (route.query.tab as SettingsTab)
  : 'stacks'
const activeTab = ref<SettingsTab>(initialTab)
const stackDirty = ref(false)

function selectTab(tab: SettingsTab) {
  activeTab.value = tab
  router.replace({ query: { ...route.query, tab } })
}

function onTabKeydown(event: KeyboardEvent, idx: number) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const nextIdx = event.key === 'ArrowRight'
    ? (idx + 1) % tabs.length
    : (idx - 1 + tabs.length) % tabs.length
  selectTab(tabs[nextIdx].id)
}

watch(
  () => route.query.tab,
  (newTab) => {
    if (validTabs.includes(newTab as SettingsTab)) {
      activeTab.value = newTab as SettingsTab
    }
  }
)

const tabs: Array<{ id: SettingsTab; label: string; description: string; icon: any }> = [
  { id: 'stacks', label: 'Stacks & Services', description: 'Compose files, .env configuration, and DockTun companions', icon: Layers },
  { id: 'general', label: 'Security & Proxy', description: 'Administrator password and optional local reverse proxy', icon: Shield },
  { id: 'updates', label: 'Updates & Diagnostics', description: 'Release channels, system health checks, and support bundles', icon: Activity },
  { id: 'backups', label: 'Backups & Recovery', description: 'Project archives, encrypted backups, and disaster recovery', icon: HardDrive },
]

const activeTabMeta = computed(() => tabs.find((t) => t.id === activeTab.value) || tabs[0])

// Password State
const form = reactive({ current_password: '', new_password: '', confirm: '' })
const message = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const loading = ref(false)
const showPasswords = ref(false)
const passwordsMismatch = computed(() => Boolean(form.confirm) && form.new_password !== form.confirm)

async function changePassword() {
  if (!form.current_password || !form.new_password) {
    message.value = { type: 'error', text: 'Please fill in both your current and new password.' }
    return
  }
  if (form.new_password !== form.confirm) {
    message.value = { type: 'error', text: 'New passwords do not match.' }
    return
  }
  loading.value = true
  message.value = null
  try {
    await apiFetch('/api/settings/password', { method: 'POST', body: JSON.stringify(form) })
    auth.logout()
    await router.push('/login')
    form.current_password = ''
    form.new_password = ''
    form.confirm = ''
  } catch (e: any) {
    message.value = { type: 'error', text: e.message || 'Failed to update password.' }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 class="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
        <p class="text-xs text-slate-600 mt-1">{{ activeTabMeta.description }}</p>
      </div>
    </header>

    <!-- Settings Navigation Tabs -->
    <div
      class="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      role="tablist"
      aria-label="Settings sections"
    >
      <button
        v-for="(tab, idx) in tabs"
        :key="tab.id"
        :id="'settings-tab-' + tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        :aria-controls="'settings-panel-' + tab.id"
        @click="selectTab(tab.id)"
        @keydown="onTabKeydown($event, idx)"
        class="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer"
        :class="
          activeTab === tab.id
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900'
        "
      >
        <component :is="tab.icon" class="h-3.5 w-3.5 shrink-0" />
        <span>{{ tab.label }}</span>
        <span
          v-if="tab.id === 'stacks' && stackDirty"
          class="h-2 w-2 rounded-full"
          :class="activeTab === tab.id ? 'bg-amber-300' : 'bg-amber-500'"
          title="Unsaved stack edits"
        ></span>
      </button>
    </div>

    <!-- Tab 1: Stacks & Services -->
    <div
      v-show="activeTab === 'stacks'"
      id="settings-panel-stacks"
      role="tabpanel"
      aria-labelledby="settings-tab-stacks"
      class="space-y-6"
    >
      <StackSettings @dirty-change="stackDirty = $event" />
      <ManagedServices />
    </div>

    <!-- Tab 2: Security & Proxy -->
    <div
      v-show="activeTab === 'general'"
      id="settings-panel-general"
      role="tabpanel"
      aria-labelledby="settings-tab-general"
      class="space-y-6"
    >
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section class="cyber-card space-y-4">
          <div class="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/60">
                <KeyRound class="h-5 w-5" />
              </div>
              <div>
                <h2 class="text-base font-semibold text-slate-900">Admin Password</h2>
                <p class="text-xs text-slate-600">Rotate your password. Saving signs out current sessions.</p>
              </div>
            </div>
            <button
              type="button"
              @click="showPasswords = !showPasswords"
              class="cyber-btn-secondary px-2.5 py-1.5 text-xs gap-1"
              :aria-label="showPasswords ? 'Hide passwords' : 'Show passwords'"
            >
              <EyeOff v-if="showPasswords" class="h-3.5 w-3.5" />
              <Eye v-else class="h-3.5 w-3.5" />
              <span>{{ showPasswords ? 'Hide' : 'Show' }}</span>
            </button>
          </div>

          <div
            v-if="message"
            role="alert"
            class="rounded-lg border p-3 text-xs flex items-center gap-2"
            :class="message.type === 'success' ? 'border-emerald-200 text-emerald-800 bg-emerald-50' : 'border-rose-200 text-rose-800 bg-rose-50'"
          >
            <CheckCircle2 v-if="message.type === 'success'" class="w-4 h-4 shrink-0 text-emerald-600" />
            <AlertCircle v-else class="w-4 h-4 shrink-0 text-rose-600" />
            <span>{{ message.text }}</span>
          </div>

          <form @submit.prevent="changePassword" class="space-y-3.5">
            <div class="space-y-1">
              <label for="settings-current-password" class="block text-xs font-medium text-slate-700">Current Password</label>
              <input
                id="settings-current-password"
                v-model="form.current_password"
                :type="showPasswords ? 'text' : 'password'"
                autocomplete="current-password"
                required
                :disabled="loading"
                class="cyber-input w-full"
              />
            </div>
            <div class="space-y-1">
              <label for="settings-new-password" class="block text-xs font-medium text-slate-700">New Password</label>
              <input
                id="settings-new-password"
                v-model="form.new_password"
                :type="showPasswords ? 'text' : 'password'"
                autocomplete="new-password"
                required
                :disabled="loading"
                class="cyber-input w-full"
              />
            </div>
            <div class="space-y-1">
              <label for="settings-confirm-password" class="block text-xs font-medium text-slate-700">Confirm New Password</label>
              <input
                id="settings-confirm-password"
                v-model="form.confirm"
                :type="showPasswords ? 'text' : 'password'"
                autocomplete="new-password"
                required
                :disabled="loading"
                class="cyber-input w-full"
                :class="passwordsMismatch ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500' : ''"
              />
              <p v-if="passwordsMismatch" class="text-[11px] text-rose-600">New passwords do not match.</p>
            </div>

            <button
              type="submit"
              :disabled="loading || passwordsMismatch || !form.current_password || !form.new_password"
              class="cyber-btn w-full gap-2"
            >
              <Loader2 v-if="loading" class="h-3.5 w-3.5 animate-spin" />
              <span>{{ loading ? 'Updating Password…' : 'Update Password' }}</span>
            </button>
          </form>
        </section>

        <LocalProxy />
      </div>
    </div>

    <!-- Tab 3: Updates & Diagnostics -->
    <div
      v-show="activeTab === 'updates'"
      id="settings-panel-updates"
      role="tabpanel"
      aria-labelledby="settings-tab-updates"
      class="space-y-6"
    >
      <UpdateChannel />
      <SystemDiagnostics />
      <OperationsCenter />
    </div>

    <!-- Tab 4: Backups & Recovery -->
    <div
      v-show="activeTab === 'backups'"
      id="settings-panel-backups"
      role="tabpanel"
      aria-labelledby="settings-tab-backups"
      class="space-y-6"
    >
      <ProjectBackups />
      <RecoveryCenter />
      <DisasterRecovery />
    </div>
  </div>
</template>
