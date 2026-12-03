const IEC_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB']

export function isContainerRunning(container) {
  if (!container) return false
  if (typeof container.state === 'string' && container.state.trim() !== '') {
    return container.state.trim().toLowerCase() === 'running'
  }
  const status = typeof container.status === 'string' ? container.status.trim() : ''
  return /^up\b/i.test(status) && !/\(paused\)/i.test(status)
}

export function getContainerStateTone(container) {
  const rawState = typeof container?.state === 'string' ? container.state.trim().toLowerCase() : ''
  const status = typeof container?.status === 'string' ? container.status.trim().toLowerCase() : ''
  const state = rawState || (isContainerRunning(container) ? 'running' : status.includes('paused') ? 'paused' : 'stopped')

  if (state === 'running') {
    return {
      label: 'running',
      dotClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    }
  }
  if (state === 'restarting') {
    return {
      label: 'restarting',
      dotClass: 'bg-amber-500 animate-pulse',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    }
  }
  if (state === 'paused') {
    return {
      label: 'paused',
      dotClass: 'bg-amber-400',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    }
  }
  if (state === 'dead') {
    return {
      label: 'dead',
      dotClass: 'bg-rose-500',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    }
  }
  return {
    label: state || 'stopped',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  }
}

export function formatBinaryBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  const idx = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), IEC_UNITS.length - 1))
  const value = bytes / 1024 ** idx
  return `${idx === 0 ? Math.round(value) : value.toFixed(1)} ${IEC_UNITS[idx]}`
}

export function formatPercent(value) {
  if (!Number.isFinite(value) || value < 0) return '—'
  return `${value.toFixed(1)}%`
}

export function formatUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  if (seconds < 60) return '< 1m'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function formatWindowDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const totalSeconds = Math.round(ms / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}

export function summarizeHostCpu(host, containers = []) {
  const runningContainers = Array.isArray(containers) ? containers.filter(isContainerRunning) : []
  const sampledCount = runningContainers.filter((c) => {
    const raw = typeof c?.cpu_percent === 'string' ? c.cpu_percent.trim() : ''
    if (!raw) return false
    const parsed = Number.parseFloat(raw.replace('%', ''))
    return Number.isFinite(parsed) && parsed >= 0
  }).length

  const cpus = Number.isFinite(host?.cpus) && host.cpus > 0 ? host.cpus : null
  const available = Boolean(host?.cpu_available) && Number.isFinite(host?.total_cpu_percent) && host.total_cpu_percent >= 0
  const rawPercent = available ? host.total_cpu_percent : null
  const coresUsed = rawPercent !== null ? rawPercent / 100 : null
  const capacityPercent = rawPercent !== null && cpus !== null ? rawPercent / cpus : null
  const barPercent = capacityPercent !== null
    ? Math.min(Math.max(capacityPercent, 0), 100)
    : rawPercent !== null
      ? Math.min(Math.max(rawPercent, 0), 100)
      : 0

  return {
    cpus,
    runningCount: runningContainers.length,
    sampledCount,
    available,
    rawPercent,
    coresUsed,
    capacityPercent,
    barPercent,
  }
}

export function generateSparkline(data, width = 240, height = 44, { minMaxFloor = 10 } = {}) {
  const valid = Array.isArray(data) ? data.filter((v) => Number.isFinite(v) && v >= 0) : []
  if (valid.length < 2) {
    return { path: '', area: '', min: null, max: null, latest: valid.length === 1 ? valid[0] : null }
  }

  const maxData = Math.max(...valid)
  const minData = Math.min(...valid)
  const scaleMax = Math.max(maxData, minMaxFloor)
  const range = scaleMax || 1
  const step = width / (valid.length - 1)

  const points = valid.map((val, idx) => {
    const x = idx * step
    const y = height - (val / range) * (height - 6) - 3
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })

  const path = `M ${points.join(' L ')}`
  const area = `${path} L ${width},${height} L 0,${height} Z`
  return { path, area, min: minData, max: maxData, latest: valid[valid.length - 1] }
}

export function getUsageBarClass(pct, variant = 'cpu') {
  const value = Number.isFinite(pct) ? pct : 0
  if (value >= 85) return 'bg-rose-500'
  const amberThreshold = variant === 'cpu' ? 50 : 70
  if (value >= amberThreshold) return 'bg-amber-500'
  if (variant === 'mem') return 'bg-purple-500'
  if (variant === 'disk') return 'bg-emerald-500'
  return 'bg-indigo-500'
}

export function getUsageTextClass(pct, variant = 'cpu') {
  const value = Number.isFinite(pct) ? pct : 0
  if (value >= 85) return 'text-rose-600'
  const amberThreshold = variant === 'cpu' ? 50 : 70
  if (value >= amberThreshold) return 'text-amber-600'
  if (variant === 'mem') return 'text-purple-700'
  if (variant === 'disk') return 'text-emerald-700'
  return 'text-indigo-600'
}

export function filterAndSortContainers(containers, { searchQuery = '', stackFilter = 'all', stateFilter = 'all', sortBy = 'cpu_desc' } = {}) {
  if (!Array.isArray(containers)) return []
  let list = [...containers]

  const q = typeof searchQuery === 'string' ? searchQuery.trim().toLowerCase() : ''
  if (q) {
    list = list.filter(
      (c) =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.image || '').toLowerCase().includes(q) ||
        (c.project && c.project.toLowerCase().includes(q))
    )
  }

  if (stackFilter !== 'all') {
    if (stackFilter === '__standalone__') {
      list = list.filter((c) => !c.project)
    } else {
      list = list.filter((c) => c.project === stackFilter)
    }
  }

  if (stateFilter === 'running') {
    list = list.filter(isContainerRunning)
  } else if (stateFilter === 'stopped') {
    list = list.filter((c) => !isContainerRunning(c))
  }

  list.sort((a, b) => {
    const aRunning = isContainerRunning(a)
    const bRunning = isContainerRunning(b)
    switch (sortBy) {
      case 'cpu_desc': {
        const diff = (bRunning ? b.cpu_num || 0 : -1) - (aRunning ? a.cpu_num || 0 : -1)
        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '')
      }
      case 'cpu_asc': {
        if (aRunning !== bRunning) return aRunning ? -1 : 1
        const diff = (a.cpu_num || 0) - (b.cpu_num || 0)
        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '')
      }
      case 'mem_desc': {
        const diff = (bRunning ? b.mem_bytes || 0 : -1) - (aRunning ? a.mem_bytes || 0 : -1)
        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '')
      }
      case 'mem_asc': {
        if (aRunning !== bRunning) return aRunning ? -1 : 1
        const diff = (a.mem_bytes || 0) - (b.mem_bytes || 0)
        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '')
      }
      case 'pids': {
        const diff = (bRunning ? b.pids || 0 : -1) - (aRunning ? a.pids || 0 : -1)
        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '')
      }
      case 'name_desc':
        return (b.name || '').localeCompare(a.name || '')
      case 'name':
      default:
        return (a.name || '').localeCompare(b.name || '')
    }
  })

  return list
}

export function getTelemetryStatus({ loading = false, hasData = false, error = '', updateInterval = 5000, dockerAvailable = true } = {}) {
  if (error && !hasData) {
    return {
      kind: 'disconnected',
      label: 'Disconnected',
      pulse: false,
      pillClass: 'bg-rose-500/10 text-rose-700 border-rose-500/20',
      dotClass: 'text-rose-500',
    }
  }
  if (error && hasData) {
    return {
      kind: 'stale',
      label: 'Stale · Reconnecting',
      pulse: false,
      pillClass: 'bg-amber-500/10 text-amber-800 border-amber-500/25',
      dotClass: 'text-amber-500',
    }
  }
  if (loading && !hasData) {
    return {
      kind: 'connecting',
      label: 'Connecting…',
      pulse: true,
      pillClass: 'bg-indigo-500/10 text-indigo-700 border-indigo-500/20',
      dotClass: 'text-indigo-500',
    }
  }
  if (hasData && dockerAvailable === false) {
    return {
      kind: 'docker-offline',
      label: 'Docker Offline',
      pulse: false,
      pillClass: 'bg-amber-500/10 text-amber-800 border-amber-500/25',
      dotClass: 'text-amber-500',
    }
  }
  if (updateInterval === 0) {
    return {
      kind: 'paused',
      label: 'Paused',
      pulse: false,
      pillClass: 'bg-slate-100 text-slate-700 border-slate-300/80',
      dotClass: 'text-slate-500',
    }
  }
  const sec = Math.round(updateInterval / 1000)
  return {
    kind: 'live',
    label: `Live · ${sec}s`,
    pulse: true,
    pillClass: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20',
    dotClass: 'text-emerald-500',
  }
}

export function getTunnelTelemetryState(metrics) {
  if (!metrics) return 'inactive'
  if (metrics.tunnel_available === true) return 'connected'
  if (metrics.tunnel_running === true) return 'unreachable'
  if (metrics.tunnel_running === false) return 'inactive'
  if (typeof metrics.raw === 'string' && metrics.raw.length > 0) return 'connected'
  return 'inactive'
}

export function formatResponseCodeEntries(responseCodes) {
  if (!responseCodes || typeof responseCodes !== 'object') return []
  return Object.entries(responseCodes)
    .filter(([, count]) => Number.isFinite(count) && count >= 0)
    .sort(([a], [b]) => Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b))
    .map(([code, count]) => {
      const n = Number.parseInt(code, 10)
      let badgeClass = 'bg-slate-100 text-slate-700 border-slate-200'
      if (n >= 200 && n < 300) badgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200'
      else if (n >= 300 && n < 400) badgeClass = 'bg-sky-50 text-sky-700 border-sky-200'
      else if (n >= 400 && n < 500) badgeClass = 'bg-amber-50 text-amber-800 border-amber-200'
      else if (n >= 500) badgeClass = 'bg-rose-50 text-rose-700 border-rose-200'
      return { code, count, badgeClass }
    })
}
