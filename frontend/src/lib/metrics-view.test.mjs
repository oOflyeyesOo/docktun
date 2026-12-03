import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isContainerRunning,
  getContainerStateTone,
  formatBinaryBytes,
  formatPercent,
  formatUptime,
  formatWindowDuration,
  summarizeHostCpu,
  generateSparkline,
  getUsageBarClass,
  filterAndSortContainers,
  getTelemetryStatus,
  getTunnelTelemetryState,
  formatResponseCodeEntries,
} from './metrics-view.mjs'

test('container running detection distinguishes paused and restarting from running', () => {
  assert.equal(isContainerRunning({ state: 'running', status: 'Up 2 hours' }), true)
  assert.equal(isContainerRunning({ state: 'paused', status: 'Up 2 hours (Paused)' }), false)
  assert.equal(isContainerRunning({ state: 'restarting', status: 'Restarting (1) 5 seconds ago' }), false)
  assert.equal(isContainerRunning({ state: 'exited', status: 'Exited (0) 10 minutes ago' }), false)
  assert.equal(getContainerStateTone({ state: 'paused' }).label, 'paused')
  assert.equal(getContainerStateTone({ state: 'restarting' }).label, 'restarting')
  assert.equal(getContainerStateTone({ state: 'dead' }).label, 'dead')
})

test('binary byte and percent formatters handle zero, bounds, and unavailable values', () => {
  assert.equal(formatBinaryBytes(0), '0 B')
  assert.equal(formatBinaryBytes(1024), '1.0 KiB')
  assert.equal(formatBinaryBytes(1024 ** 3 * 2.5), '2.5 GiB')
  assert.equal(formatBinaryBytes(1024 ** 5), '1024.0 TiB')
  assert.equal(formatBinaryBytes(undefined), '—')
  assert.equal(formatPercent(0), '0.0%')
  assert.equal(formatPercent(42.36), '42.4%')
  assert.equal(formatPercent(null), '—')
  assert.equal(formatUptime(30), '< 1m')
  assert.equal(formatUptime(3660), '1h 1m')
  assert.equal(formatWindowDuration(45000), '45s')
  assert.equal(formatWindowDuration(150000), '2m 30s')
})

test('host CPU summary normalizes multi-core percentage against host vCPUs', () => {
  const summary = summarizeHostCpu(
    { cpus: 4, total_cpu_percent: 150, cpu_available: true },
    [
      { state: 'running', cpu_percent: '100.0%' },
      { state: 'running', cpu_percent: '50.0%' },
      { state: 'exited', cpu_percent: '' },
    ]
  )
  assert.equal(summary.cpus, 4)
  assert.equal(summary.runningCount, 2)
  assert.equal(summary.sampledCount, 2)
  assert.equal(summary.rawPercent, 150)
  assert.equal(summary.coresUsed, 1.5)
  assert.equal(summary.capacityPercent, 37.5)
  assert.equal(summary.barPercent, 37.5)

  const partial = summarizeHostCpu(
    { cpus: 4, total_cpu_percent: 25, cpu_available: false },
    [
      { state: 'running', cpu_percent: '25.0%' },
      { state: 'running', cpu_percent: '' },
    ]
  )
  assert.equal(partial.available, false)
  assert.equal(partial.sampledCount, 1)
  assert.equal(partial.runningCount, 2)
  assert.equal(partial.capacityPercent, null)
})

test('sparkline generates valid path and bounds only when >= 2 finite points exist', () => {
  const single = generateSparkline([12.5])
  assert.equal(single.path, '')
  assert.equal(single.latest, 12.5)

  const multi = generateSparkline([0, 25, 50])
  assert.ok(multi.path.startsWith('M '))
  assert.ok(multi.area.endsWith('Z'))
  assert.equal(multi.min, 0)
  assert.equal(multi.max, 50)
  assert.equal(multi.latest, 50)
})

test('filtering and sorting keeps stopped containers below running containers on ascending resource sorts', () => {
  const containers = [
    { name: 'stopped-app', state: 'exited', cpu_num: 0, mem_bytes: 0, pids: 0, project: 'media' },
    { name: 'idle-app', state: 'running', cpu_num: 0.1, mem_bytes: 1024, pids: 2, project: 'media' },
    { name: 'busy-app', state: 'running', cpu_num: 45, mem_bytes: 4096, pids: 12 },
  ]

  const ascCpu = filterAndSortContainers(containers, { sortBy: 'cpu_asc' })
  assert.deepEqual(ascCpu.map((c) => c.name), ['idle-app', 'busy-app', 'stopped-app'])

  const standalone = filterAndSortContainers(containers, { stackFilter: '__standalone__' })
  assert.deepEqual(standalone.map((c) => c.name), ['busy-app'])

  const stoppedOnly = filterAndSortContainers(containers, { stateFilter: 'stopped' })
  assert.deepEqual(stoppedOnly.map((c) => c.name), ['stopped-app'])
})

test('telemetry status and tunnel state accurately reflect disconnected, paused, and inactive states', () => {
  assert.equal(getTelemetryStatus({ error: 'Network error', hasData: false }).kind, 'disconnected')
  assert.equal(getTelemetryStatus({ error: 'Timeout', hasData: true }).kind, 'stale')
  assert.equal(getTelemetryStatus({ hasData: true, dockerAvailable: false }).kind, 'docker-offline')
  assert.equal(getTelemetryStatus({ hasData: true, updateInterval: 0 }).kind, 'paused')
  assert.equal(getTelemetryStatus({ hasData: true, updateInterval: 5000 }).label, 'Live · 5s')

  assert.equal(getTunnelTelemetryState({ tunnel_running: false, tunnel_available: false, total_requests: 0 }), 'inactive')
  assert.equal(getTunnelTelemetryState({ tunnel_running: true, tunnel_available: false }), 'unreachable')
  assert.equal(getTunnelTelemetryState({ tunnel_running: true, tunnel_available: true }), 'connected')

  assert.equal(getUsageBarClass(90, 'mem'), 'bg-rose-500')
  assert.equal(getUsageBarClass(75, 'mem'), 'bg-amber-500')
  assert.equal(getUsageBarClass(40, 'mem'), 'bg-purple-500')

  const codes = formatResponseCodeEntries({ '502': 2, '200': 100 })
  assert.deepEqual(codes.map((c) => c.code), ['200', '502'])
  assert.ok(codes[0].badgeClass.includes('emerald'))
  assert.ok(codes[1].badgeClass.includes('rose'))
})
