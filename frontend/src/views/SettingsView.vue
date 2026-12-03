<script setup lang="ts">
import { ref, reactive, watch } from 'vue'
import { KeyRound, CheckCircle2, AlertCircle, Layers, Shield, Activity, HardDrive } from 'lucide-vue-next'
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

function selectTab(tab: SettingsTab) {
  activeTab.value = tab
  router.replace({ query: { ...route.query, tab } })
}

watch(
  () => route.query.tab,
  (newTab) => {
    if (validTabs.includes(newTab as SettingsTab)) {
      activeTab.value = newTab as SettingsTab
    }
  }
)

const tabs: Array<{ id: SettingsTab; label: string; icon: any }> = [
  { id: 'stacks', label: 'Stacks & Services', icon: Layers },
  { id: 'general', label: 'Security & Proxy', icon: Shield },
  { id: 'updates', label: 'Updates & Diagnostics', icon: Activity },
  { id: 'backups', label: 'Backups & Recovery', icon: HardDrive },
]

// Password State
const form = reactive({ current_password: '', new_password: '', confirm: '' })
const message = ref<{ type: string; text: string } | null>(null)
const loading = ref(false)

async function changePassword() {
  if (form.new_password !== form.confirm) {
    message.value = { type: 'error', text: 'Passwords do not match' }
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
    message.value = { type: 'error', text: e.message }
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 class="cyber-heading text-xl lg:text-2xl">Settings</h1>
        <p class="text-xs text-muted font-mono mt-1">Manage stacks, services, security, updates, and backups.</p>
      </div>
    </div>

    <!-- Settings Navigation Tabs -->
    <div class="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3" role="tablist" aria-label="Settings sections">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        @click="selectTab(tab.id)"
        class="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer"
        :class="
          activeTab === tab.id
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900'
        "
      >
        <component :is="tab.icon" class="h-3.5 w-3.5" />
        <span>{{ tab.label }}</span>
      </button>
    </div>

    <!-- Tab 1: Stacks & Services -->
    <div v-show="activeTab === 'stacks'" class="space-y-6">
      <StackSettings />
      <ManagedServices />
    </div>

    <!-- Tab 2: Security & Proxy -->
    <div v-show="activeTab === 'general'" class="space-y-6">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="cyber-card space-y-4">
          <div class="flex items-center gap-2 border-b border-border pb-3">
            <KeyRound class="w-4 h-4 text-neon" />
            <h2 class="text-xs text-muted uppercase tracking-widest font-mono">// Admin Password</h2>
          </div>

          <div
            v-if="message"
            class="border p-3 text-xs font-mono flex items-center gap-2 rounded-lg"
            :class="message.type === 'success' ? 'border-neon text-neon bg-neon/5' : 'border-danger text-danger bg-danger/5'"
          >
            <CheckCircle2 v-if="message.type === 'success'" class="w-4 h-4 text-emerald-600" />
            <AlertCircle v-else class="w-4 h-4 text-red-600" />
            <span>{{ message.text }}</span>
          </div>

          <div class="space-y-3">
            <div class="space-y-1">
              <label class="text-[10px] text-muted uppercase tracking-widest font-mono">Current Password</label>
              <input v-model="form.current_password" type="password" class="cyber-input w-full" />
            </div>
            <div class="space-y-1">
              <label class="text-[10px] text-muted uppercase tracking-widest font-mono">New Password</label>
              <input v-model="form.new_password" type="password" class="cyber-input w-full" />
            </div>
            <div class="space-y-1">
              <label class="text-[10px] text-muted uppercase tracking-widest font-mono">Confirm New Password</label>
              <input v-model="form.confirm" type="password" class="cyber-input w-full" />
            </div>
          </div>

          <button @click="changePassword" :disabled="loading" class="cyber-btn w-full">
            {{ loading ? 'UPDATING PASSWORD...' : 'UPDATE PASSWORD' }}
          </button>
        </div>

        <LocalProxy />
      </div>
    </div>

    <!-- Tab 3: Updates & Diagnostics -->
    <div v-show="activeTab === 'updates'" class="space-y-6">
      <UpdateChannel />
      <SystemDiagnostics />
      <OperationsCenter />
    </div>

    <!-- Tab 4: Backups & Recovery -->
    <div v-show="activeTab === 'backups'" class="space-y-6">
      <ProjectBackups />
      <RecoveryCenter />
      <DisasterRecovery />
    </div>
  </div>
</template>
