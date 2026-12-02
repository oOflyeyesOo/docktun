import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PROJECTS_NAVIGATION_PREFERENCE_KEY,
  readProjectsNavigationPreference,
  writeProjectsNavigationPreference,
} from './projects-navigation-preference.mjs'

test('Projects navigation is hidden unless explicitly enabled', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null }

  assert.equal(readProjectsNavigationPreference(storage), false)
  values.set(PROJECTS_NAVIGATION_PREFERENCE_KEY, 'true')
  assert.equal(readProjectsNavigationPreference(storage), true)
  values.set(PROJECTS_NAVIGATION_PREFERENCE_KEY, 'false')
  assert.equal(readProjectsNavigationPreference(storage), false)
})

test('Projects navigation preference persists and reports storage failures', () => {
  const values = new Map()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }

  assert.equal(writeProjectsNavigationPreference(true, storage), true)
  assert.equal(values.get(PROJECTS_NAVIGATION_PREFERENCE_KEY), 'true')
  assert.equal(readProjectsNavigationPreference(storage), true)
  assert.equal(writeProjectsNavigationPreference(false, {
    setItem() { throw new Error('storage denied') },
  }), false)
})
