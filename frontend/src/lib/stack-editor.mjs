export function analyzeStackFile(kind, content) {
  const text = typeof content === 'string' ? content : ''
  const lines = text === '' ? [] : text.split(/\r?\n/)
  const lineCount = lines.length
  const charCount = text.length

  if (kind === 'env') {
    let variableCount = 0
    const invalidLines = []
    lines.forEach((raw, idx) => {
      const trimmed = raw.trim()
      if (!trimmed || trimmed.startsWith('#')) return
      const eq = trimmed.indexOf('=')
      if (eq <= 0) {
        invalidLines.push(idx + 1)
      } else {
        variableCount++
      }
    })
    return {
      lineCount,
      charCount,
      variableCount,
      invalidLines,
      missingServicesKey: false,
    }
  }

  const hasNonCommentContent = lines.some((raw) => {
    const trimmed = raw.trim()
    return trimmed !== '' && !trimmed.startsWith('#')
  })
  const hasServicesKey = lines.some((raw) => /^services\s*:/.test(raw.trim()))

  return {
    lineCount,
    charCount,
    variableCount: 0,
    invalidLines: [],
    missingServicesKey: hasNonCommentContent && !hasServicesKey,
  }
}
