export const clipboardFailureMessage = 'Could not copy to the clipboard. Allow clipboard access or select and copy the text manually.'

export async function defaultWriteText(text) {
  const nav = globalThis.navigator
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text)
      return
    } catch {
      // Fall through to execCommand fallback on HTTP / restricted contexts
    }
  }
  const doc = globalThis.document
  if (doc && typeof doc.execCommand === 'function' && doc.body) {
    const textarea = doc.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    textarea.style.top = '0'
    textarea.style.opacity = '0'
    doc.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, textarea.value.length)
    let copied = false
    try {
      copied = doc.execCommand('copy')
    } finally {
      textarea.remove()
    }
    if (copied) return
  }
  throw new Error('Clipboard unavailable')
}

// Keep feedback bound to the latest request, including repeated copies of the
// same item. Browser clipboard access can reject or be unavailable on HTTP.
export function createClipboardFeedback({
  onChange,
  onError = () => {},
  writeText = defaultWriteText,
  schedule = setTimeout,
  cancel = clearTimeout,
  duration = 2000,
}) {
  let revision = 0
  let timer = null
  let disposed = false

  function reset() {
    revision++
    if (timer !== null) cancel(timer)
    timer = null
    if (!disposed) onChange(null)
  }

  async function copy(key, text) {
    if (disposed) return false
    reset()
    const request = revision
    const current = () => !disposed && revision === request
    try {
      await writeText(text)
      if (!current()) return false
      onChange(key)
      timer = schedule(() => {
        if (current()) {
          timer = null
          onChange(null)
        }
      }, duration)
      return true
    } catch {
      if (current()) onError(clipboardFailureMessage)
      return false
    }
  }

  function dispose() {
    disposed = true
    reset()
  }

  return { copy, reset, dispose }
}
