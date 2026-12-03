<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { AlertCircle, Check, Copy, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, User } from 'lucide-vue-next'
import { useAuthStore } from '../stores/auth'
import { useClipboardFeedback } from '../composables/useClipboardFeedback'

const router = useRouter()
const auth = useAuthStore()
const form = reactive({ setup_token: '', admin_username: 'admin', admin_password: '', confirm: '' })
const checkingSetup = ref(true)
const busy = ref(false)
const error = ref('')
const showPassword = ref(false)
const copiedKey = ref<string | null>(null)
const clipboard = useClipboardFeedback<string>(
  (key) => { copiedKey.value = key },
  (msg) => { error.value = msg },
)

const tokenCommand = 'docker exec docktun cat /app/data/setup.token'
const passwordsMismatch = computed(() => Boolean(form.confirm) && form.admin_password !== form.confirm)

onMounted(async () => {
  try {
    const r = await fetch('/api/setup/status')
    const state = await r.json()
    if (state.completed) {
      await router.replace('/login')
      return
    }
  } catch {
    error.value = 'Unable to reach DockTun. Refresh to try again.'
  } finally {
    checkingSetup.value = false
  }
})

async function createAccount() {
  error.value = ''
  if (form.admin_password !== form.confirm) {
    error.value = 'Passwords do not match.'
    return
  }
  busy.value = true
  try {
    const response = await fetch('/api/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setup_token: form.setup_token,
        admin_username: form.admin_username,
        admin_password: form.admin_password,
      }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Unable to create account.')
    auth.setAuth(result.access_token, result.username, result.refresh_token)
    await router.replace('/')
  } catch (e: any) {
    error.value = e.message || 'Unable to create account.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center bg-slate-50 p-4 sm:p-6 relative overflow-hidden">
    <div class="absolute -top-40 -left-40 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
    <div class="absolute -bottom-40 -right-40 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none"></div>

    <div class="w-full max-w-md relative z-10">
      <div class="rounded-2xl border border-slate-200/80 bg-white/85 p-7 sm:p-8 shadow-sm backdrop-blur-xl">
        <div class="text-center mb-6">
          <div class="inline-flex items-center justify-center p-3 rounded-2xl bg-indigo-600/10 border border-indigo-500/20 mb-4 shadow-sm">
            <img src="/icon.png" alt="DockTun" class="w-9 h-9 object-contain" />
          </div>
          <h1 class="text-2xl font-semibold tracking-tight text-slate-900">Create administrator account</h1>
          <p class="text-xs text-slate-600 mt-1.5 leading-relaxed">
            Secure your Docker workspace. Exposure providers can be enabled independently whenever you need them.
          </p>
        </div>

        <div v-if="checkingSetup" class="py-8 text-center text-xs text-slate-600">
          <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
          Checking setup status…
        </div>

        <form v-else class="space-y-4" @submit.prevent="createAccount">
          <div
            v-if="error"
            role="alert"
            class="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 text-xs flex items-center gap-2.5"
          >
            <AlertCircle class="w-4 h-4 shrink-0 text-rose-600" />
            <span>{{ error }}</span>
          </div>

          <div class="space-y-1.5">
            <label for="setup-token" class="block text-xs font-medium text-slate-700">Ownership code</label>
            <div class="relative">
              <div class="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <ShieldCheck class="w-4 h-4" />
              </div>
              <input
                id="setup-token"
                v-model="form.setup_token"
                type="password"
                required
                autocomplete="off"
                :disabled="busy"
                placeholder="Paste setup token"
                class="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition"
              />
            </div>
            <div class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span>Read the code on your server:</span>
                <button
                  type="button"
                  @click="clipboard.copy('setup-cmd', tokenCommand)"
                  class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50 transition"
                >
                  <Check v-if="copiedKey === 'setup-cmd'" class="w-3 h-3 text-emerald-600" />
                  <Copy v-else class="w-3 h-3" />
                  <span>{{ copiedKey === 'setup-cmd' ? 'Copied' : 'Copy' }}</span>
                </button>
              </div>
              <code class="block font-mono text-[11px] text-slate-800 break-all select-all">{{ tokenCommand }}</code>
            </div>
          </div>

          <div class="space-y-1.5">
            <label for="setup-username" class="block text-xs font-medium text-slate-700">Username</label>
            <div class="relative">
              <div class="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <User class="w-4 h-4" />
              </div>
              <input
                id="setup-username"
                v-model="form.admin_username"
                required
                maxlength="128"
                autocomplete="username"
                :disabled="busy"
                class="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition"
              />
            </div>
          </div>

          <div class="space-y-1.5">
            <label for="setup-password" class="block text-xs font-medium text-slate-700">Password (12–72 bytes)</label>
            <div class="relative">
              <div class="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <KeyRound class="w-4 h-4" />
              </div>
              <input
                id="setup-password"
                v-model="form.admin_password"
                :type="showPassword ? 'text' : 'password'"
                required
                minlength="12"
                autocomplete="new-password"
                :disabled="busy"
                placeholder="At least 12 characters"
                class="w-full pl-10 pr-10 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition"
              />
              <button
                type="button"
                @click="showPassword = !showPassword"
                class="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-800 transition"
                :aria-label="showPassword ? 'Hide password' : 'Show password'"
              >
                <EyeOff v-if="showPassword" class="w-4 h-4" />
                <Eye v-else class="w-4 h-4" />
              </button>
            </div>
          </div>

          <div class="space-y-1.5">
            <label for="setup-confirm" class="block text-xs font-medium text-slate-700">Confirm password</label>
            <input
              id="setup-confirm"
              v-model="form.confirm"
              :type="showPassword ? 'text' : 'password'"
              required
              autocomplete="new-password"
              :disabled="busy"
              placeholder="Re-enter password"
              class="w-full px-3.5 py-2.5 bg-slate-50/80 border rounded-xl text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-1 transition"
              :class="passwordsMismatch ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500' : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500'"
            />
            <p v-if="passwordsMismatch" class="text-[11px] text-rose-600">Passwords do not match yet.</p>
          </div>

          <button
            type="submit"
            :disabled="busy || passwordsMismatch"
            class="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition duration-150 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Loader2 v-if="busy" class="w-4 h-4 animate-spin" />
            <span>{{ busy ? 'Creating account…' : 'Create account' }}</span>
          </button>

          <div class="pt-2 text-center">
            <router-link to="/login" class="text-xs font-medium text-indigo-600 hover:text-indigo-700 underline underline-offset-2">
              Already configured? Sign in
            </router-link>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
