import { ref } from 'vue'
import {
  readProjectsNavigationPreference,
  writeProjectsNavigationPreference,
} from '../lib/projects-navigation-preference.mjs'

const showProjectsNavigation = ref(readProjectsNavigationPreference())

export function useNavigationPreferences() {
  function setShowProjectsNavigation(show: boolean) {
    if (!writeProjectsNavigationPreference(show)) return false
    showProjectsNavigation.value = show
    return true
  }

  return { showProjectsNavigation, setShowProjectsNavigation }
}
