export const PROJECTS_NAVIGATION_PREFERENCE_KEY = 'docktun_show_projects_navigation'

function getStorage(storage) {
  if (storage !== undefined) return storage
  try {
    return globalThis.localStorage
  } catch {
    return null
  }
}

export function readProjectsNavigationPreference(storage) {
  try {
    return getStorage(storage)?.getItem(PROJECTS_NAVIGATION_PREFERENCE_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeProjectsNavigationPreference(show, storage) {
  try {
    const target = getStorage(storage)
    if (!target) return false
    target.setItem(PROJECTS_NAVIGATION_PREFERENCE_KEY, String(show))
    return true
  } catch {
    return false
  }
}
