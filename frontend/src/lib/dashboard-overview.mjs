export function cleanContainerName(name = '') {
  return String(name || '').trim().replace(/^\/+/, '')
}

export function pluralize(count, singular, plural = `${singular}s`) {
  const n = Number.isFinite(count) ? count : 0
  return `${n} ${n === 1 ? singular : plural}`
}

export function resolveEngineCpus(engine, metrics) {
  if (Number.isFinite(engine?.cpus) && engine.cpus > 0) return engine.cpus
  if (Number.isFinite(metrics?.host?.cpus) && metrics.host.cpus > 0) return metrics.host.cpus
  return null
}

export function progressBarToneClass(percent) {
  if (!Number.isFinite(percent)) return 'bg-indigo-500'
  if (percent >= 90) return 'bg-rose-500'
  if (percent >= 75) return 'bg-amber-500'
  return 'bg-indigo-500'
}

export function toneBadgeClasses(tone = 'slate') {
  switch (tone) {
    case 'emerald':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800'
    case 'amber':
      return 'border-amber-200 bg-amber-50 text-amber-900'
    case 'rose':
      return 'border-rose-200 bg-rose-50 text-rose-800'
    case 'indigo':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800'
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700'
  }
}

export function formatCloudflareCard(status, statusError = '', loading = false) {
  if (statusError) {
    return { label: 'Unavailable', tone: 'rose', detailHint: '' }
  }
  if (!status) {
    return { label: loading ? 'Loading…' : 'Unavailable', tone: 'slate', detailHint: '' }
  }
  if (status.running) {
    const connections = Number.isFinite(status.ha_connections) && status.ha_connections > 0
      ? `${status.ha_connections} HA conn`
      : ''
    const detailHint = [status.tunnel_name, connections].filter(Boolean).join(' · ')
    return { label: 'Running', tone: 'emerald', detailHint }
  }
  switch (status.status) {
    case 'disabled':
      return { label: 'Optional', tone: 'slate', detailHint: '' }
    case 'not installed':
      return { label: 'Not installed', tone: 'slate', detailHint: '' }
    case 'failed':
      return { label: 'Failed', tone: 'rose', detailHint: status.last_error || '' }
    case 'stopped':
      return { label: 'Stopped', tone: 'amber', detailHint: '' }
    default: {
      const raw = String(status.status || '').trim()
      const label = raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Unknown'
      return { label, tone: 'slate', detailHint: status.last_error || '' }
    }
  }
}

export function formatWireguardCard(containers, containerError = '', loading = false) {
  if (containerError) {
    return { label: 'Unavailable', tone: 'rose' }
  }
  if (!containers) {
    return { label: loading ? 'Loading…' : 'Unavailable', tone: 'slate' }
  }
  const companion = containers.find(c => cleanContainerName(c.name) === 'docktun-wireguard')
  if (!companion) {
    return { label: 'Existing VPN', tone: 'slate' }
  }
  if (companion.running) {
    return { label: 'Companion running', tone: 'emerald' }
  }
  return { label: 'Companion stopped', tone: 'amber' }
}

export function classifyAttentionContainer(container = {}) {
  const state = String(container.state || '').toLowerCase()
  const status = String(container.status || '')
  if (state === 'dead') return { label: 'Dead', tone: 'rose' }
  if (/unhealthy/i.test(status)) return { label: 'Unhealthy', tone: 'rose' }
  if (state === 'restarting') return { label: 'Restarting', tone: 'amber' }
  const label = state ? state.charAt(0).toUpperCase() + state.slice(1) : 'Attention'
  return { label, tone: 'amber' }
}

export function parseAuditTimestamp(value) {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  const raw = String(value).trim()
  if (!raw) return null
  // SQLite CURRENT_TIMESTAMP produces "YYYY-MM-DD HH:MM:SS" in UTC without a Z suffix.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatRelativeTime(value, nowMs = Date.now()) {
  const date = parseAuditTimestamp(value)
  if (!date) return ''
  const diffSec = Math.max(0, Math.floor((nowMs - date.getTime()) / 1000))
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay}d ago`
}

const AUDIT_ACTION_LABELS = {
  login: 'Sign in',
  logout: 'Sign out',
  restart: 'Tunnel restart',
  config_edit: 'Config edit',
  project_create: 'Stack created',
  project_up: 'Stack started',
  project_down: 'Stack stopped',
  project_restart: 'Stack restarted',
  project_deploy: 'Git deploy',
  project_compose_save: 'Compose edit',
  docker_run: 'Container run',
  exposure_update: 'Exposure update',
}

export function formatAuditAction(action = '') {
  const key = String(action || '').trim()
  if (!key) return 'Activity'
  if (AUDIT_ACTION_LABELS[key]) return AUDIT_ACTION_LABELS[key]
  const words = key.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function auditActionTone(action = '') {
  const key = String(action || '').toLowerCase()
  if (!key) return 'slate'
  if (/remove|delete|fail|error|down|stop|prune/.test(key)) return 'rose'
  if (/create|up|start|deploy|run|connect/.test(key)) return 'emerald'
  if (/restart|edit|update|save|config|exposure/.test(key)) return 'amber'
  return 'slate'
}

export function auditEventText(event = {}) {
  const detail = typeof event.detail === 'string' ? event.detail.trim() : ''
  if (detail) return detail
  const legacyDetails = typeof event.details === 'string' ? event.details.trim() : ''
  if (legacyDetails) return legacyDetails
  return formatAuditAction(event.action)
}
