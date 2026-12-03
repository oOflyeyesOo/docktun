// Pure helpers for LogsView, Audit Trail, and NotificationsView.
// Keep Tailwind class names inside .vue files so Tailwind's content scanner sees them.

const ERROR_PATTERN = /\b(err|error|fatal|panic|fail|failed|failure|exception|crit|critical)\b/i
const WARN_PATTERN = /\b(wrn|warn|warning|deprecated)\b/i
const INFO_PATTERN = /\b(inf|info|notice)\b/i

export function classifyLogSeverity(line) {
  if (!line || typeof line !== 'string') return 'default'
  if (ERROR_PATTERN.test(line)) return 'error'
  if (WARN_PATTERN.test(line)) return 'warn'
  if (INFO_PATTERN.test(line)) return 'info'
  return 'default'
}

export function matchesLogLevel(line, level) {
  if (!level || level === 'all') return true
  return classifyLogSeverity(line) === level
}

export function countLogSeverities(lines) {
  const counts = { all: 0, error: 0, warn: 0, info: 0 }
  if (!Array.isArray(lines)) return counts
  counts.all = lines.length
  for (const line of lines) {
    const severity = classifyLogSeverity(line)
    if (severity === 'error') counts.error++
    else if (severity === 'warn') counts.warn++
    else if (severity === 'info') counts.info++
  }
  return counts
}

export function describeStreamStatus({
  source,
  wsStatus,
  paused = false,
  loading = false,
  hasError = false,
}) {
  if (source === 'cloudflared') {
    if (paused && wsStatus === 'OPEN') {
      return { tone: 'amber', label: 'Paused · WebSocket', pulse: false, canReconnect: false }
    }
    switch (wsStatus) {
      case 'OPEN':
        return { tone: 'emerald', label: 'Live · WebSocket', pulse: true, canReconnect: false }
      case 'CONNECTING':
        return { tone: 'amber', label: 'Connecting…', pulse: true, canReconnect: false }
      case 'STANDBY':
        return { tone: 'slate', label: 'Standby', pulse: false, canReconnect: true }
      case 'CLOSED':
      case 'DISCONNECTED':
      default:
        return { tone: 'rose', label: 'Disconnected', pulse: false, canReconnect: true }
    }
  }

  if (hasError) {
    return { tone: 'rose', label: 'Poll Error', pulse: false, canReconnect: false }
  }
  if (paused) {
    return { tone: 'slate', label: 'Paused', pulse: false, canReconnect: false }
  }
  if (loading) {
    return { tone: 'sky', label: 'Syncing…', pulse: true, canReconnect: false }
  }
  return { tone: 'cyan', label: 'Polling · 3s', pulse: true, canReconnect: false }
}

export function getAuditActionTone(action) {
  const a = (action || '').toLowerCase()
  if (a === 'login' || a === 'tailscale_up' || a === 'start') return 'emerald'
  if (a === 'logout' || a === 'stop' || a === 'tailscale_down' || a.includes('delete') || a.includes('prune')) return 'rose'
  if (a.includes('deploy') || a.includes('run') || a.includes('rollback') || a.includes('restore')) return 'violet'
  if (a.includes('project') || a.includes('compose')) return 'indigo'
  if (a.includes('config') || a.includes('cloudflare') || a.includes('tailscale') || a.includes('wireguard') || a.includes('exposure')) return 'cyan'
  if (a.includes('update') || a.includes('backup') || a.includes('restart')) return 'amber'
  return 'slate'
}

export function formatAuditDetail(detail) {
  if (!detail || typeof detail !== 'string') {
    return { formatted: '', isJson: false, lineCount: 0 }
  }
  const trimmed = detail.trim()
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed = JSON.parse(trimmed)
      const formatted = JSON.stringify(parsed, null, 2)
      return { formatted, isJson: true, lineCount: formatted.split('\n').length }
    } catch {
      // Fall back to raw text when detail is not valid JSON
    }
  }
  return { formatted: detail, isJson: false, lineCount: detail.split('\n').length }
}

export function formatTimestampLabel(value) {
  if (!value) return '—'
  // SQLite CURRENT_TIMESTAMP produces "YYYY-MM-DD HH:MM:SS" in UTC without timezone suffix.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value.trim())
    ? value.trim().replace(' ', 'T') + 'Z'
    : value
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

export function isValidHttpUrl(value) {
  const trimmed = (value || '').trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function serializeNotificationConfig(cfg) {
  return JSON.stringify({
    enabled: Boolean(cfg?.enabled),
    type: cfg?.type || 'discord',
    webhook_url: (cfg?.webhook_url || '').trim(),
    telegram_bot_token: cfg?.telegram_bot_token || '',
    telegram_chat_id: (cfg?.telegram_chat_id || '').trim(),
    notify_tunnel_down: Boolean(cfg?.notify_tunnel_down),
    notify_container_stop: Boolean(cfg?.notify_container_stop),
    notify_deploy_finish: Boolean(cfg?.notify_deploy_finish),
    notify_high_usage: Boolean(cfg?.notify_high_usage),
    cpu_threshold_percent: Number(cfg?.cpu_threshold_percent ?? 85),
    memory_threshold_percent: Number(cfg?.memory_threshold_percent ?? 85),
  })
}

export function validateNotificationConfig(cfg) {
  const errors = []
  const warnings = []
  const type = cfg?.type || 'discord'

  if (type === 'telegram') {
    const hasToken = Boolean(cfg?.telegram_bot_token?.trim())
    const hasChatId = Boolean(cfg?.telegram_chat_id?.trim())
    const hasFallbackUrl = Boolean(cfg?.webhook_url?.trim())
    if ((!hasToken || !hasChatId) && !hasFallbackUrl) {
      if (cfg?.enabled) {
        errors.push('Telegram monitoring is enabled, but Bot Token and Chat ID are incomplete.')
      } else {
        warnings.push('Enter both your Telegram Bot Token and Chat ID to test or enable alerts.')
      }
    }
  } else {
    const url = (cfg?.webhook_url || '').trim()
    if (!url) {
      if (cfg?.enabled) {
        errors.push('Monitoring is enabled, but the destination URL is empty.')
      }
    } else if (!isValidHttpUrl(url)) {
      errors.push('Destination URL must be a valid http:// or https:// URL.')
    }
  }

  const activeRules = [
    cfg?.notify_tunnel_down,
    cfg?.notify_container_stop,
    cfg?.notify_deploy_finish,
    cfg?.notify_high_usage,
  ].filter(Boolean).length

  if (cfg?.enabled && activeRules === 0) {
    warnings.push('Monitoring is enabled, but all event subscriptions are turned off — no alerts will fire.')
  }

  return {
    errors,
    warnings,
    activeRules,
    canTest:
      type === 'telegram'
        ? Boolean((cfg?.telegram_bot_token?.trim() && cfg?.telegram_chat_id?.trim()) || isValidHttpUrl(cfg?.webhook_url))
        : isValidHttpUrl(cfg?.webhook_url),
  }
}
