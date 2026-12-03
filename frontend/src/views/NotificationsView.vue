<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import {
  Bell,
  Send,
  Save,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  Globe,
  Server,
  Rocket,
  Cpu,
  ShieldCheck,
  Radio,
  Info,
  Eye,
  EyeOff,
  Check,
  X,
  Undo2,
} from 'lucide-vue-next'
import { useApi } from '../composables/useApi'
import { createAsyncScope } from '../lib/async-lifecycle.mjs'
import {
  formatTimestampLabel,
  isValidHttpUrl,
  serializeNotificationConfig,
  validateNotificationConfig,
} from '../lib/logs-alerts.mjs'

const { apiFetch } = useApi()

interface NotificationConfig {
  enabled: boolean
  type: 'discord' | 'telegram' | 'slack' | 'ntfy' | 'webhook'
  webhook_url: string
  telegram_bot_token?: string
  telegram_chat_id?: string
  notify_tunnel_down: boolean
  notify_container_stop: boolean
  notify_deploy_finish: boolean
  notify_high_usage: boolean
  cpu_threshold_percent: number
  memory_threshold_percent: number
  last_tested_at?: string
  last_status?: string
}

const defaultConfig = (): NotificationConfig => ({
  enabled: false,
  type: 'discord',
  webhook_url: '',
  telegram_bot_token: '',
  telegram_chat_id: '',
  notify_tunnel_down: true,
  notify_container_stop: true,
  notify_deploy_finish: true,
  notify_high_usage: true,
  cpu_threshold_percent: 85,
  memory_threshold_percent: 85,
  last_tested_at: '',
  last_status: '',
})

const form = reactive<NotificationConfig>(defaultConfig())
const baselineConfig = ref<NotificationConfig>(defaultConfig())
const savedSnapshot = ref(serializeNotificationConfig(defaultConfig()))

const loading = ref(true)
const loadedOnce = ref(false)
const loadError = ref('')
const saving = ref(false)
const testing = ref(false)
const showBotToken = ref(false)
const message = ref<{ type: 'success' | 'error'; text: string } | null>(null)

const loadScope = createAsyncScope()
let messageTimer: ReturnType<typeof setTimeout> | null = null

const channelOptions = [
  {
    id: 'discord',
    name: 'Discord',
    desc: 'Rich embed webhook alerts to a Discord channel',
    hint: 'Create an Incoming Webhook under Discord Server Settings → Integrations → Webhooks.',
    formatLabel: 'Discord Webhook URL',
    color: 'hover:border-indigo-300 hover:bg-indigo-50/40',
    selectedBorder: 'border-indigo-400 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-400/40',
    badgeClass: 'bg-indigo-600 text-white',
    placeholder: 'https://discord.com/api/webhooks/...',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    desc: 'Instant direct messages via Telegram Bot API',
    hint: 'Create a bot with @BotFather for the token, and send /start to your bot before testing.',
    formatLabel: 'Bot API Credentials',
    color: 'hover:border-sky-300 hover:bg-sky-50/50',
    selectedBorder: 'border-sky-400 bg-sky-50/80 text-sky-900 ring-1 ring-sky-400/40',
    badgeClass: 'bg-sky-600 text-white',
    placeholder: 'Bot Token & Chat ID',
  },
  {
    id: 'slack',
    name: 'Slack',
    desc: 'Incoming Webhook messages to your Slack channel',
    hint: 'Enable Incoming Webhooks in your Slack App settings and paste the workspace webhook URL.',
    formatLabel: 'Slack Webhook URL',
    color: 'hover:border-emerald-300 hover:bg-emerald-50/40',
    selectedBorder: 'border-emerald-400 bg-emerald-50/70 text-emerald-900 ring-1 ring-emerald-400/40',
    badgeClass: 'bg-emerald-600 text-white',
    placeholder: 'https://hooks.slack.com/services/...',
  },
  {
    id: 'ntfy',
    name: 'Ntfy.sh',
    desc: 'Self-hosted or cloud push notifications to mobile/desktop',
    hint: 'Use a hard-to-guess topic name on ntfy.sh or point to your private self-hosted ntfy server.',
    formatLabel: 'https://ntfy.sh/<topic>',
    color: 'hover:border-amber-300 hover:bg-amber-50/40',
    selectedBorder: 'border-amber-400 bg-amber-50/70 text-amber-900 ring-1 ring-amber-400/40',
    badgeClass: 'bg-amber-600 text-white',
    placeholder: 'https://ntfy.sh/my_docktun_alerts',
  },
  {
    id: 'webhook',
    name: 'Generic Webhook',
    desc: 'Custom HTTP POST JSON payload to any server or API',
    hint: 'Receives JSON POST bodies with event, message, source ("DockTun"), and RFC3339 timestamp.',
    formatLabel: 'HTTP POST Endpoint',
    color: 'hover:border-cyan-300 hover:bg-cyan-50/40',
    selectedBorder: 'border-cyan-400 bg-cyan-50/70 text-cyan-900 ring-1 ring-cyan-400/40',
    badgeClass: 'bg-cyan-600 text-white',
    placeholder: 'https://api.yourdomain.com/webhook',
  },
] as const

const activeChannel = computed(
  () => channelOptions.find((c) => c.id === form.type) || channelOptions[0]
)

const isDirty = computed(
  () => loadedOnce.value && serializeNotificationConfig(form) !== savedSnapshot.value
)

const validation = computed(() => validateNotificationConfig(form))

const isTelegramTokenMasked = computed(
  () => Boolean(form.telegram_bot_token && form.telegram_bot_token.includes('•'))
)

const hasUrlFormatError = computed(
  () =>
    form.type !== 'telegram' &&
    Boolean(form.webhook_url?.trim()) &&
    !isValidHttpUrl(form.webhook_url)
)

const lastTestFailed = computed(() => {
  const s = (form.last_status || '').toLowerCase()
  return s.includes('error') || s.includes('failed')
})

function setFeedback(type: 'success' | 'error', text: string, autoClearMs = 0) {
  if (messageTimer) {
    clearTimeout(messageTimer)
    messageTimer = null
  }
  message.value = { type, text }
  if (autoClearMs > 0) {
    messageTimer = setTimeout(() => {
      if (message.value?.text === text) message.value = null
      messageTimer = null
    }, autoClearMs)
  }
}

function syncBaseline() {
  const snapshotCopy: NotificationConfig = {
    enabled: form.enabled,
    type: form.type,
    webhook_url: form.webhook_url,
    telegram_bot_token: form.telegram_bot_token || '',
    telegram_chat_id: form.telegram_chat_id || '',
    notify_tunnel_down: form.notify_tunnel_down,
    notify_container_stop: form.notify_container_stop,
    notify_deploy_finish: form.notify_deploy_finish,
    notify_high_usage: form.notify_high_usage,
    cpu_threshold_percent: form.cpu_threshold_percent,
    memory_threshold_percent: form.memory_threshold_percent,
    last_tested_at: form.last_tested_at || '',
    last_status: form.last_status || '',
  }
  baselineConfig.value = snapshotCopy
  savedSnapshot.value = serializeNotificationConfig(snapshotCopy)
}

function resetUnsaved() {
  Object.assign(form, baselineConfig.value)
  message.value = null
}

async function load() {
  const current = loadScope.begin()
  loading.value = true
  loadError.value = ''
  try {
    const data = await apiFetch<NotificationConfig>('/api/notifications')
    if (!current()) return
    if (data) {
      Object.assign(form, defaultConfig(), data)
    }
    loadedOnce.value = true
    syncBaseline()
  } catch (err: any) {
    if (!current()) return
    loadError.value = err?.message || 'Unable to load alert configuration from server.'
  } finally {
    if (current()) loading.value = false
  }
}

async function save() {
  if (validation.value.errors.length > 0) {
    setFeedback('error', validation.value.errors[0])
    return
  }
  saving.value = true
  message.value = null
  try {
    await apiFetch('/api/notifications', {
      method: 'PUT',
      body: JSON.stringify(form),
    })
    syncBaseline()
    setFeedback('success', 'Alert configuration saved successfully.', 4500)
  } catch (e: any) {
    setFeedback('error', e?.message || 'Failed to save configuration.')
  } finally {
    saving.value = false
  }
}

async function testAlert() {
  if (!validation.value.canTest) {
    setFeedback('error', 'Provide valid channel credentials before sending a test alert.')
    return
  }
  testing.value = true
  message.value = null
  try {
    // Save first so the backend test endpoint uses the latest form values.
    await apiFetch('/api/notifications', {
      method: 'PUT',
      body: JSON.stringify(form),
    })
    syncBaseline()
    const res: any = await apiFetch('/api/notifications/test', { method: 'POST' })
    form.last_tested_at = res.timestamp || new Date().toISOString()
    form.last_status = res.status_msg || 'Sent successfully'
    syncBaseline()
    setFeedback('success', `Test alert dispatched successfully to ${activeChannel.value.name}.`)
  } catch (e: any) {
    form.last_tested_at = new Date().toISOString()
    form.last_status = 'Delivery Failed: ' + (e?.message || 'Unknown error')
    setFeedback(
      'error',
      e?.message || 'Webhook test delivery failed. Please verify your URL or credentials.'
    )
  } finally {
    testing.value = false
  }
}

onMounted(() => {
  load()
})

onUnmounted(() => {
  loadScope.dispose()
  if (messageTimer) clearTimeout(messageTimer)
})
</script>

<template>
  <div class="space-y-6 max-w-4xl">
    <!-- Header -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
      <div>
        <div class="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">
          <Bell class="h-3.5 w-3.5 text-indigo-600" />
          <span>Incident & Health Alerts</span>
        </div>
        <div class="mt-0.5 flex flex-wrap items-center gap-2.5">
          <h1 class="text-xl lg:text-2xl font-bold tracking-tight text-slate-900">
            Alerts & Notifications
          </h1>
          <span
            v-if="isDirty"
            class="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800"
          >
            Unsaved changes
          </span>
        </div>
        <p class="mt-1 text-xs text-slate-600">
          Receive realtime alerts (and recovery notices) for tunnel outages, container crashes, deployments, and host CPU/RAM spikes. Checks run every 30 seconds.
        </p>
      </div>

      <!-- Master Toggle & Status Badge -->
      <div class="flex items-center gap-3 self-start sm:self-center">
        <span
          class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider"
          :class="
            form.enabled
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-slate-100 text-slate-600 border-slate-300'
          "
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="form.enabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'"
          ></span>
          <span>{{ form.enabled ? 'Monitoring Enabled' : 'Alerts Disabled' }}</span>
        </span>

        <label class="relative inline-flex items-center cursor-pointer" aria-label="Enable alert monitoring">
          <input
            type="checkbox"
            v-model="form.enabled"
            :disabled="!loadedOnce"
            class="sr-only peer"
          />
          <div
            class="w-11 h-6 bg-slate-300 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-indigo-500/30 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:shadow-sm after:transition-all peer-checked:bg-emerald-500 peer-disabled:opacity-50"
          ></div>
        </label>
      </div>
    </div>

    <!-- Initial Load Error State -->
    <div
      v-if="loadError"
      role="alert"
      class="cyber-card border-rose-200 bg-rose-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div class="flex items-start gap-2.5 text-xs text-rose-800">
        <AlertTriangle class="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
        <div>
          <p class="font-semibold">Failed to load saved alert configuration</p>
          <p class="mt-0.5 text-rose-700">{{ loadError }}</p>
        </div>
      </div>
      <button type="button" @click="load" :disabled="loading" class="cyber-btn-secondary shrink-0 text-xs">
        <RotateCcw class="h-3.5 w-3.5 mr-1.5" :class="loading ? 'animate-spin' : ''" />
        <span>Retry</span>
      </button>
    </div>

    <!-- Loading Skeleton -->
    <div v-if="loading && !loadedOnce && !loadError" class="space-y-4">
      <div v-for="n in 3" :key="n" class="cyber-card animate-pulse space-y-3">
        <div class="h-4 w-44 rounded bg-slate-200"></div>
        <div class="h-3 w-72 rounded bg-slate-100"></div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div class="h-20 rounded-xl bg-slate-100"></div>
          <div class="h-20 rounded-xl bg-slate-100"></div>
          <div class="h-20 rounded-xl bg-slate-100"></div>
        </div>
      </div>
    </div>

    <template v-else-if="loadedOnce">
      <!-- Feedback Message Banner -->
      <div
        v-if="message"
        role="status"
        class="border px-4 py-3 rounded-xl text-xs flex items-center justify-between gap-3 shadow-sm"
        :class="
          message.type === 'success'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : 'border-rose-200 bg-rose-50 text-rose-800'
        "
      >
        <div class="flex items-center gap-2.5">
          <CheckCircle2 v-if="message.type === 'success'" class="h-4 w-4 shrink-0 text-emerald-600" />
          <AlertTriangle v-else class="h-4 w-4 shrink-0 text-rose-600" />
          <span class="font-medium">{{ message.text }}</span>
        </div>
        <button
          type="button"
          @click="message = null"
          class="text-slate-500 hover:text-slate-800 p-0.5 rounded"
          aria-label="Dismiss notification"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <!-- Configuration Warnings (e.g. enabled with 0 rules) -->
      <div
        v-if="validation.warnings.length"
        role="status"
        class="border border-amber-200 bg-amber-50 px-4 py-2.5 rounded-xl text-xs text-amber-800 flex items-center gap-2.5"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 text-amber-600" />
        <span>{{ validation.warnings[0] }}</span>
      </div>

      <!-- 1. Notification Channel Selection -->
      <div class="cyber-card space-y-4">
        <div class="border-b border-slate-200 pb-2.5">
          <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
            <Radio class="h-4 w-4 text-indigo-600" />
            <span>1. Choose Notification Channel</span>
          </h2>
          <p class="mt-0.5 text-[11px] text-slate-600">Select where alerts and test pings will be dispatched.</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          <button
            v-for="c in channelOptions"
            :key="c.id"
            type="button"
            @click="form.type = c.id"
            class="flex flex-col text-left p-3.5 rounded-xl border transition-all cursor-pointer relative"
            :class="
              form.type === c.id
                ? c.selectedBorder
                : 'border-slate-200 bg-white text-slate-700 ' + c.color
            "
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold font-mono">{{ c.name }}</span>
              <span
                v-if="form.type === c.id"
                class="inline-flex h-4 w-4 items-center justify-center rounded-full"
                :class="c.badgeClass"
              >
                <Check class="h-2.5 w-2.5" />
              </span>
            </div>
            <span class="text-[11px] text-slate-600 mt-1 leading-snug">{{ c.desc }}</span>
          </button>
        </div>
      </div>

      <!-- 2. Channel Credentials & Endpoint -->
      <div class="cyber-card space-y-4">
        <div class="border-b border-slate-200 pb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Globe class="h-4 w-4 text-indigo-600" />
              <span>2. Channel Endpoint & Credentials</span>
            </h2>
            <p class="mt-0.5 text-[11px] text-slate-600">
              Provide the destination URL or bot credentials for <strong>{{ activeChannel.name }}</strong>.
            </p>
          </div>
          <span class="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-mono text-slate-600">
            {{ activeChannel.formatLabel }}
          </span>
        </div>

        <!-- Telegram Specific Fields -->
        <template v-if="form.type === 'telegram'">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="space-y-1.5">
              <label for="tg-bot-token" class="block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                Telegram Bot Token
              </label>
              <div class="relative">
                <input
                  id="tg-bot-token"
                  v-model="form.telegram_bot_token"
                  :type="showBotToken ? 'text' : 'password'"
                  placeholder="123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ"
                  class="cyber-input !text-xs font-mono pr-9"
                  autocomplete="off"
                />
                <button
                  type="button"
                  @click="showBotToken = !showBotToken"
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors"
                  :title="showBotToken ? 'Hide token' : 'Show token'"
                  :aria-label="showBotToken ? 'Hide token' : 'Show token'"
                >
                  <EyeOff v-if="showBotToken" class="h-3.5 w-3.5" />
                  <Eye v-else class="h-3.5 w-3.5" />
                </button>
              </div>
              <p v-if="isTelegramTokenMasked" class="text-[11px] text-indigo-700">
                Saved token is masked for security. Leave as-is to keep it, or paste a new token to replace it.
              </p>
              <p v-else class="text-[11px] text-slate-500">Obtained from @BotFather on Telegram.</p>
            </div>

            <div class="space-y-1.5">
              <label for="tg-chat-id" class="block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                Telegram Chat ID
              </label>
              <input
                id="tg-chat-id"
                v-model="form.telegram_chat_id"
                type="text"
                placeholder="-100123456789 or 987654321"
                class="cyber-input !text-xs font-mono"
              />
              <p class="text-[11px] text-slate-500">Your personal user ID or group/channel ID (e.g. -100...).</p>
            </div>
          </div>
        </template>

        <!-- Webhook URL Field (Discord, Slack, Ntfy, Generic Webhook) -->
        <div v-else class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="webhook-url-input" class="block text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              {{ form.type === 'ntfy' ? 'Ntfy Topic URL' : 'Webhook URL' }}
            </label>
            <span class="text-[10px] text-slate-500 font-mono">
              {{ activeChannel.formatLabel }}
            </span>
          </div>
          <input
            id="webhook-url-input"
            v-model="form.webhook_url"
            type="url"
            :placeholder="activeChannel.placeholder"
            class="cyber-input !text-xs font-mono"
            :class="hasUrlFormatError ? '!border-rose-400 focus:!border-rose-500 focus:!ring-rose-500' : ''"
          />
          <p v-if="hasUrlFormatError" class="text-[11px] text-rose-600 font-medium">
            Enter a valid URL starting with http:// or https://.
          </p>
        </div>

        <!-- Setup Guidance Note -->
        <p class="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2 flex items-start gap-2">
          <Info class="h-3.5 w-3.5 shrink-0 text-slate-500 mt-0.5" />
          <span>{{ activeChannel.hint }}</span>
        </p>

        <!-- Test & Diagnostic Status Info -->
        <div
          v-if="form.last_tested_at"
          class="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
          :class="lastTestFailed ? 'bg-rose-50/60 border-rose-200' : 'bg-emerald-50/50 border-emerald-200'"
        >
          <div class="flex items-center gap-2 min-w-0">
            <AlertTriangle v-if="lastTestFailed" class="h-4 w-4 shrink-0 text-rose-600" />
            <CheckCircle2 v-else class="h-4 w-4 shrink-0 text-emerald-600" />
            <span class="text-slate-600 shrink-0">Last Delivery:</span>
            <span
              class="font-mono font-semibold truncate"
              :class="lastTestFailed ? 'text-rose-700' : 'text-emerald-700'"
              :title="form.last_status"
            >
              {{ form.last_status || 'Unknown' }}
            </span>
          </div>
          <div class="text-[11px] text-slate-500 font-mono shrink-0" :title="form.last_tested_at">
            Tested {{ formatTimestampLabel(form.last_tested_at) }}
          </div>
        </div>
        <div
          v-else
          class="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500 flex items-center gap-2"
        >
          <Send class="h-3.5 w-3.5 text-slate-400 shrink-0" />
          <span>No test alert sent yet — configure your channel above and click <strong>Test Alert</strong> to verify delivery.</span>
        </div>
      </div>

      <!-- 3. Alert Event Subscriptions -->
      <div class="cyber-card space-y-4">
        <div class="border-b border-slate-200 pb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <ShieldCheck class="h-4 w-4 text-indigo-600" />
              <span>3. Event Subscriptions & Trigger Rules</span>
            </h2>
            <p class="mt-0.5 text-[11px] text-slate-600">Select which occurrences should generate an instant notification.</p>
          </div>
          <span
            class="rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
            :class="
              validation.activeRules > 0
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : 'bg-slate-100 text-slate-600 border-slate-300'
            "
          >
            {{ validation.activeRules }} of 4 active
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <!-- Tunnel Outage -->
          <label
            class="flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer"
            :class="
              form.notify_tunnel_down
                ? 'border-indigo-300 bg-indigo-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            "
          >
            <input
              type="checkbox"
              v-model="form.notify_tunnel_down"
              class="h-4 w-4 mt-0.5 rounded border-slate-300 cursor-pointer"
            />
            <div class="space-y-0.5">
              <span class="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Globe class="h-3.5 w-3.5 text-cyan-600" />
                <span>Cloudflare Tunnel Outage</span>
              </span>
              <p class="text-[11px] text-slate-600">
                Triggers if the cloudflared connector stops or drops, plus a recovery notice when it comes back up.
              </p>
            </div>
          </label>

          <!-- Container Stopped / Crashed -->
          <label
            class="flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer"
            :class="
              form.notify_container_stop
                ? 'border-indigo-300 bg-indigo-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            "
          >
            <input
              type="checkbox"
              v-model="form.notify_container_stop"
              class="h-4 w-4 mt-0.5 rounded border-slate-300 cursor-pointer"
            />
            <div class="space-y-0.5">
              <span class="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Server class="h-3.5 w-3.5 text-rose-600" />
                <span>Container Crashes & Exits</span>
              </span>
              <p class="text-[11px] text-slate-600">
                Triggers when a monitored container stops or is removed, and notifies when it runs again.
              </p>
            </div>
          </label>

          <!-- Compose Deployment Finished -->
          <label
            class="flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer"
            :class="
              form.notify_deploy_finish
                ? 'border-indigo-300 bg-indigo-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            "
          >
            <input
              type="checkbox"
              v-model="form.notify_deploy_finish"
              class="h-4 w-4 mt-0.5 rounded border-slate-300 cursor-pointer"
            />
            <div class="space-y-0.5">
              <span class="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Rocket class="h-3.5 w-3.5 text-indigo-600" />
                <span>Compose & Git Deployments</span>
              </span>
              <p class="text-[11px] text-slate-600">
                Triggers when a stack deployment finishes with its success or failure outcome.
              </p>
            </div>
          </label>

          <!-- High Host Resource Usage -->
          <label
            class="flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer"
            :class="
              form.notify_high_usage
                ? 'border-indigo-300 bg-indigo-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            "
          >
            <input
              type="checkbox"
              v-model="form.notify_high_usage"
              class="h-4 w-4 mt-0.5 rounded border-slate-300 cursor-pointer"
            />
            <div class="space-y-0.5">
              <span class="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Cpu class="h-3.5 w-3.5 text-amber-600" />
                <span>High CPU & RAM Thresholds</span>
              </span>
              <p class="text-[11px] text-slate-600">
                Alerts when Docker workload usage crosses your threshold, and again upon recovery.
              </p>
            </div>
          </label>
        </div>

        <!-- Threshold Controls (when notify_high_usage is active) -->
        <div v-if="form.notify_high_usage" class="pt-4 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div class="flex items-center justify-between text-[11px]">
              <label for="cpu-threshold-range" class="font-semibold uppercase tracking-wider text-slate-600">
                CPU Alert Threshold
              </label>
              <span class="text-indigo-700 font-mono font-bold tabular-nums">{{ form.cpu_threshold_percent }}%</span>
            </div>
            <input
              id="cpu-threshold-range"
              type="range"
              min="50"
              max="98"
              step="1"
              v-model.number="form.cpu_threshold_percent"
              class="w-full accent-indigo-600 cursor-pointer"
            />
            <div class="flex justify-between text-[10px] font-mono text-slate-400">
              <span>50%</span>
              <span>75%</span>
              <span>98%</span>
            </div>
          </div>

          <div class="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div class="flex items-center justify-between text-[11px]">
              <label for="mem-threshold-range" class="font-semibold uppercase tracking-wider text-slate-600">
                RAM Alert Threshold
              </label>
              <span class="text-emerald-700 font-mono font-bold tabular-nums">{{ form.memory_threshold_percent }}%</span>
            </div>
            <input
              id="mem-threshold-range"
              type="range"
              min="50"
              max="98"
              step="1"
              v-model.number="form.memory_threshold_percent"
              class="w-full accent-emerald-600 cursor-pointer"
            />
            <div class="flex justify-between text-[10px] font-mono text-slate-400">
              <span>50%</span>
              <span>75%</span>
              <span>98%</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Validation Error Callout -->
      <div
        v-if="validation.errors.length"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 flex items-center gap-2.5"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 text-rose-600" />
        <span>{{ validation.errors[0] }}</span>
      </div>

      <!-- Action Buttons -->
      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div class="text-xs text-slate-500">
          Saved changes take effect immediately across all background monitors.
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <button
            v-if="isDirty"
            type="button"
            @click="resetUnsaved"
            :disabled="saving || testing"
            class="cyber-btn-secondary flex items-center gap-1.5 text-xs py-2 px-3.5"
          >
            <Undo2 class="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            @click="testAlert"
            :disabled="testing || saving || !validation.canTest"
            class="cyber-btn-secondary flex items-center gap-1.5 text-xs py-2 px-4 text-indigo-700"
            title="Saves current settings and sends a live test alert to verify delivery"
          >
            <RotateCcw v-if="testing" class="h-3.5 w-3.5 animate-spin" />
            <Send v-else class="h-3.5 w-3.5" />
            <span>{{ testing ? 'Sending Test…' : 'Save & Test Alert' }}</span>
          </button>

          <button
            type="button"
            @click="save"
            :disabled="saving || testing || validation.errors.length > 0"
            class="cyber-btn flex items-center gap-1.5 text-xs py-2 px-5"
          >
            <RotateCcw v-if="saving" class="h-3.5 w-3.5 animate-spin" />
            <Save v-else class="h-3.5 w-3.5" />
            <span>{{ saving ? 'Saving…' : 'Save Alerts Configuration' }}</span>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
