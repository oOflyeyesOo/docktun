import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyLogSeverity,
  matchesLogLevel,
  countLogSeverities,
  describeStreamStatus,
  getAuditActionTone,
  formatAuditDetail,
  formatTimestampLabel,
  isValidHttpUrl,
  serializeNotificationConfig,
  validateNotificationConfig,
} from './logs-alerts.mjs'

test('classifyLogSeverity and matchesLogLevel recognize structured cloudflared and container logs', () => {
  assert.equal(classifyLogSeverity('2026-12-03T04:00:00Z ERR Failed to dial edge'), 'error')
  assert.equal(classifyLogSeverity('2026-12-03T04:00:00Z WRN Connection retry in 2s'), 'warn')
  assert.equal(classifyLogSeverity('2026-12-03T04:00:00Z INF Registered tunnel connection'), 'info')
  assert.equal(classifyLogSeverity('Listening on :3001'), 'default')

  assert.equal(matchesLogLevel('2026-12-03 ERR dial error', 'error'), true)
  assert.equal(matchesLogLevel('2026-12-03 WRN high latency', 'warn'), true)
  assert.equal(matchesLogLevel('2026-12-03 INF started', 'info'), true)
  assert.equal(matchesLogLevel('2026-12-03 INF started', 'error'), false)
  assert.equal(matchesLogLevel('anything', 'all'), true)
})

test('countLogSeverities tallies total and severity counts accurately', () => {
  const counts = countLogSeverities([
    'INF ready',
    'WRN slow response',
    'ERR timeout',
    'panic: unexpected EOF',
    'plain line',
  ])
  assert.deepEqual(counts, { all: 5, error: 2, warn: 1, info: 1 })
})

test('describeStreamStatus distinguishes websocket, paused, connecting, error, and polling states', () => {
  assert.equal(describeStreamStatus({ source: 'cloudflared', wsStatus: 'OPEN' }).tone, 'emerald')
  assert.equal(describeStreamStatus({ source: 'cloudflared', wsStatus: 'OPEN', paused: true }).tone, 'amber')
  assert.equal(describeStreamStatus({ source: 'cloudflared', wsStatus: 'CONNECTING' }).label, 'Connecting…')
  assert.equal(describeStreamStatus({ source: 'cloudflared', wsStatus: 'CLOSED' }).canReconnect, true)
  assert.equal(describeStreamStatus({ source: 'abc123', loading: true }).label, 'Syncing…')
  assert.equal(describeStreamStatus({ source: 'abc123', hasError: true }).tone, 'rose')
  assert.equal(describeStreamStatus({ source: 'abc123', paused: true }).label, 'Paused')
})

test('getAuditActionTone maps backend actions to clean semantic tones', () => {
  assert.equal(getAuditActionTone('login'), 'emerald')
  assert.equal(getAuditActionTone('logout'), 'rose')
  assert.equal(getAuditActionTone('project_deploy'), 'violet')
  assert.equal(getAuditActionTone('project_compose_save'), 'indigo')
  assert.equal(getAuditActionTone('cloudflare_routes_edit'), 'cyan')
  assert.equal(getAuditActionTone('system_backup_export'), 'amber')
})

test('formatAuditDetail pretty-prints JSON and preserves plain text', () => {
  const jsonRes = formatAuditDetail('{"container":"web","port":8080}')
  assert.equal(jsonRes.isJson, true)
  assert.ok(jsonRes.formatted.includes('\n'))

  const textRes = formatAuditDetail('line 1\nline 2')
  assert.equal(textRes.isJson, false)
  assert.equal(textRes.lineCount, 2)
})

test('formatTimestampLabel handles SQLite UTC timestamps and invalid strings safely', () => {
  const formatted = formatTimestampLabel('2026-12-03 04:53:20')
  assert.notEqual(formatted, '—')
  assert.equal(formatTimestampLabel('not-a-date'), 'not-a-date')
  assert.equal(formatTimestampLabel(''), '—')
})

test('notification validation checks URLs, Telegram credentials, and active rules', () => {
  assert.equal(isValidHttpUrl('https://discord.com/api/webhooks/1/2'), true)
  assert.equal(isValidHttpUrl('ftp://invalid'), false)
  assert.equal(isValidHttpUrl('not a url'), false)

  const badUrl = validateNotificationConfig({
    enabled: true,
    type: 'discord',
    webhook_url: 'discord.com/bad',
    notify_tunnel_down: true,
  })
  assert.equal(badUrl.errors.length, 1)
  assert.equal(badUrl.canTest, false)

  const noRules = validateNotificationConfig({
    enabled: true,
    type: 'slack',
    webhook_url: 'https://hooks.slack.com/services/T/B/X',
    notify_tunnel_down: false,
    notify_container_stop: false,
    notify_deploy_finish: false,
    notify_high_usage: false,
  })
  assert.equal(noRules.errors.length, 0)
  assert.equal(noRules.warnings.length, 1)
  assert.equal(noRules.activeRules, 0)
  assert.equal(noRules.canTest, true)

  const maskedTg = validateNotificationConfig({
    enabled: true,
    type: 'telegram',
    telegram_bot_token: '••••••••1234',
    telegram_chat_id: '-100123456',
    notify_tunnel_down: true,
  })
  assert.equal(maskedTg.errors.length, 0)
  assert.equal(maskedTg.canTest, true)
})

test('serializeNotificationConfig normalizes whitespace for clean dirty detection', () => {
  const a = serializeNotificationConfig({ enabled: true, type: 'ntfy', webhook_url: ' https://ntfy.sh/test ', cpu_threshold_percent: 85 })
  const b = serializeNotificationConfig({ enabled: true, type: 'ntfy', webhook_url: 'https://ntfy.sh/test', cpu_threshold_percent: '85' })
  assert.equal(a, b)
})
