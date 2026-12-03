<script setup lang="ts">
import { computed, ref } from 'vue'
import { LayoutDashboard, ScrollText, Globe, LogOut, Bell, Cog, Server, Activity, HardDrive, Loader2 } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useRoute, useRouter } from 'vue-router'
import { useApi } from '../composables/useApi'

const emit = defineEmits<{ navigate: [] }>()
const authStore = useAuthStore()
const route = useRoute()
const router = useRouter()
const { apiFetch } = useApi()
const loggingOut = ref(false)

const nav = computed(() => [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/containers', label: 'Containers', icon: Server },
  { to: '/metrics', label: 'Metrics', icon: Activity },
  { to: '/storage', label: 'Storage', icon: HardDrive },
  { to: '/access', label: 'Exposure providers', icon: Globe },
  { to: '/logs', label: 'Logs & Audit', icon: ScrollText },
  { to: '/notifications', label: 'Alerts', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Cog },
])

const displayUsername = computed(() => authStore.username || 'admin')

function isNavActive(to: string) {
  if (to === '/') return route.path === '/'
  return route.path === to || route.path.startsWith(to + '/')
}

async function handleLogout() {
  if (loggingOut.value) return
  loggingOut.value = true
  try { await apiFetch('/auth/logout', { method: 'POST' }) } catch {}
  authStore.logout()
  await router.push('/login')
  loggingOut.value = false
}
</script>

<template>
  <aside class="flex h-full w-64 flex-col border-r border-slate-200/80 bg-slate-50 select-none">
    <!-- Brand Header -->
    <div class="border-b border-slate-200/80 p-5">
      <div class="flex items-center gap-3">
        <div class="p-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600">
          <img src="/icon.png" alt="DockTun" class="h-6 w-6 object-contain" />
        </div>
        <div class="min-w-0">
          <div class="text-sm font-bold tracking-tight text-slate-900 flex items-center gap-1.5">
            <span>DockTun</span>
            <span class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 border border-indigo-500/25">Workspace</span>
          </div>
          <div class="text-[11px] text-slate-600">Docker management</div>
        </div>
      </div>
    </div>

    <!-- Navigation Links -->
    <nav aria-label="Main navigation" class="flex-1 overflow-y-auto space-y-1 p-4">
      <p class="px-3 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">Management</p>
      <router-link
        v-for="item in nav"
        :key="item.to"
        :to="item.to"
        :aria-current="isNavActive(item.to) ? 'page' : undefined"
        @click="emit('navigate')"
        class="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors duration-150 group"
        :class="
          isNavActive(item.to)
            ? 'bg-indigo-600/10 text-indigo-700 font-semibold border-indigo-500/20'
            : 'border-transparent font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:border-slate-200/70'
        "
      >
        <component
          :is="item.icon"
          class="h-4 w-4 shrink-0 transition-colors"
          :class="isNavActive(item.to) ? 'text-indigo-600' : 'text-slate-500 group-hover:text-slate-800'"
          :stroke-width="1.8"
        />
        <span class="truncate">{{ item.label }}</span>
      </router-link>
    </nav>

    <!-- User Profile & Logout -->
    <div class="border-t border-slate-200/80 p-3.5 bg-slate-50/80">
      <div class="flex items-center justify-between gap-2 px-1">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="h-7 w-7 shrink-0 rounded-full bg-indigo-50 border border-indigo-200/80 flex items-center justify-center text-[11px] font-bold text-indigo-700 uppercase">
            {{ displayUsername[0] }}
          </div>
          <div class="min-w-0">
            <p class="text-xs font-semibold text-slate-800 truncate">{{ displayUsername }}</p>
            <p class="text-[10px] text-slate-500">Administrator</p>
          </div>
        </div>
        <button
          type="button"
          @click="handleLogout"
          :disabled="loggingOut"
          class="p-1.5 rounded-lg text-slate-600 hover:text-rose-600 hover:bg-rose-500/10 transition disabled:opacity-50"
          title="Sign out"
          aria-label="Sign out"
        >
          <Loader2 v-if="loggingOut" class="h-4 w-4 animate-spin" />
          <LogOut v-else class="h-4 w-4" :stroke-width="1.8" />
        </button>
      </div>
    </div>
  </aside>
</template>
