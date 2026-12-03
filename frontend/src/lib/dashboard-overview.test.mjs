import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanContainerName,
  pluralize,
  resolveEngineCpus,
  progressBarToneClass,
  toneBadgeClasses,
  formatCloudflareCard,
  formatWireguardCard,
  classifyAttentionContainer,
  parseAuditTimestamp,
  formatRelativeTime,
  formatAuditAction,
  auditActionTone,
  auditEventText,
} from './dashboard-overview.mjs'

test('cleanContainerName strips leading slashes and whitespace', () => {
  assert.equal(cleanContainerName('/docktun-wireguard'), 'docktun-wireguard')
  assert.equal(cleanContainerName('  //plex  '), 'plex')
  assert.equal(cleanContainerName(''), '')
})

test('pluralize handles singular, plural, zero, and custom plural forms', () => {
  assert.equal(pluralize(0, 'container'), '0 containers')
  assert.equal(pluralize(1, 'container'), '1 container')
  assert.equal(pluralize(3, 'container'), '3 containers')
  assert.equal(pluralize(1, 'stack'), '1 stack')
  assert.equal(pluralize(2, 'proxy', 'proxies'), '2 proxies')
})

test('resolveEngineCpus prefers Docker engine NCPU and falls back to host CPUs', () => {
  assert.equal(resolveEngineCpus({ cpus: 8 }, { host: { cpus: 4 } }), 8)
  assert.equal(resolveEngineCpus(null, { host: { cpus: 4 } }), 4)
  assert.equal(resolveEngineCpus({ cpus: 0 }, { host: { cpus: 0 } }), null)
  assert.equal(resolveEngineCpus(null, null), null)
})

test('progressBarToneClass escalates cleanly at 75% and 90%', () => {
  assert.equal(progressBarToneClass(25), 'bg-indigo-500')
  assert.equal(progressBarToneClass(75), 'bg-amber-500')
  assert.equal(progressBarToneClass(89.9), 'bg-amber-500')
  assert.equal(progressBarToneClass(90), 'bg-rose-500')
  assert.equal(progressBarToneClass(null), 'bg-indigo-500')
})

test('formatCloudflareCard handles loading, errors, running, disabled, stopped, and failed states', () => {
  assert.deepEqual(formatCloudflareCard(null, 'Network error', false), { label: 'Unavailable', tone: 'rose', detailHint: '' })
  assert.deepEqual(formatCloudflareCard(null, '', true), { label: 'Loading…', tone: 'slate', detailHint: '' })
  assert.deepEqual(formatCloudflareCard({ running: true, tunnel_name: 'home', ha_connections: 4 }, '', false), {
    label: 'Running',
    tone: 'emerald',
    detailHint: 'home · 4 HA conn',
  })
  assert.deepEqual(formatCloudflareCard({ running: false, status: 'disabled' }, '', false), {
    label: 'Optional',
    tone: 'slate',
    detailHint: '',
  })
  assert.deepEqual(formatCloudflareCard({ running: false, status: 'not installed' }, '', false), {
    label: 'Not installed',
    tone: 'slate',
    detailHint: '',
  })
  assert.deepEqual(formatCloudflareCard({ running: false, status: 'stopped' }, '', false), {
    label: 'Stopped',
    tone: 'amber',
    detailHint: '',
  })
  assert.deepEqual(formatCloudflareCard({ running: false, status: 'failed', last_error: 'bad token' }, '', false), {
    label: 'Failed',
    tone: 'rose',
    detailHint: 'bad token',
  })
})

test('formatWireguardCard detects companion with or without leading slash', () => {
  assert.deepEqual(formatWireguardCard(null, 'Failed', false), { label: 'Unavailable', tone: 'rose' })
  assert.deepEqual(formatWireguardCard(null, '', true), { label: 'Loading…', tone: 'slate' })
  assert.deepEqual(formatWireguardCard([{ name: 'web', running: true }], '', false), { label: 'Existing VPN', tone: 'slate' })
  assert.deepEqual(formatWireguardCard([{ name: '/docktun-wireguard', running: true }], '', false), {
    label: 'Companion running',
    tone: 'emerald',
  })
  assert.deepEqual(formatWireguardCard([{ name: 'docktun-wireguard', running: false }], '', false), {
    label: 'Companion stopped',
    tone: 'amber',
  })
})

test('classifyAttentionContainer classifies dead, unhealthy, and restarting states', () => {
  assert.deepEqual(classifyAttentionContainer({ state: 'dead', status: 'Dead' }), { label: 'Dead', tone: 'rose' })
  assert.deepEqual(classifyAttentionContainer({ state: 'running', status: 'Up 2 minutes (unhealthy)' }), {
    label: 'Unhealthy',
    tone: 'rose',
  })
  assert.deepEqual(classifyAttentionContainer({ state: 'restarting', status: 'Restarting (1) 5s ago' }), {
    label: 'Restarting',
    tone: 'amber',
  })
})

test('parseAuditTimestamp interprets SQLite UTC timestamps accurately and formats relative time', () => {
  const sqliteUtc = parseAuditTimestamp('2026-12-03 04:00:00')
  assert.equal(sqliteUtc?.toISOString(), '2026-12-03T04:00:00.000Z')

  const iso = parseAuditTimestamp('2026-12-03T04:00:00Z')
  assert.equal(iso?.toISOString(), '2026-12-03T04:00:00.000Z')

  assert.equal(parseAuditTimestamp('invalid-date'), null)

  const base = Date.parse('2026-12-03T04:05:00Z')
  assert.equal(formatRelativeTime('2026-12-03 04:04:40', base), 'Just now')
  assert.equal(formatRelativeTime('2026-12-03 04:00:00', base), '5m ago')
  assert.equal(formatRelativeTime('2026-12-03 02:05:00', base), '2h ago')
  assert.equal(formatRelativeTime('2026-12-01 04:05:00', base), '2d ago')
})

test('auditEventText reads backend detail field and falls back cleanly', () => {
  assert.equal(auditEventText({ action: 'project_up', detail: 'Started media stack' }), 'Started media stack')
  assert.equal(auditEventText({ action: 'login', details: 'Legacy details field' }), 'Legacy details field')
  assert.equal(auditEventText({ action: 'config_edit', detail: '' }), 'Config edit')
  assert.equal(formatAuditAction('container_restart'), 'Container restart')
  assert.equal(auditActionTone('project_up'), 'emerald')
  assert.equal(auditActionTone('container_remove'), 'rose')
  assert.equal(auditActionTone('config_edit'), 'amber')
  assert.match(toneBadgeClasses('emerald'), /emerald/)
})
