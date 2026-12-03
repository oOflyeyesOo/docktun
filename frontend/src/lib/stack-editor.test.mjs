import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeStackFile } from './stack-editor.mjs'

test('analyzeStackFile reports compose line counts and missing services key warning', () => {
  const empty = analyzeStackFile('compose', '')
  assert.equal(empty.lineCount, 0)
  assert.equal(empty.missingServicesKey, false)

  const valid = analyzeStackFile('compose', 'services:\n  web:\n    image: nginx:latest\n')
  assert.equal(valid.lineCount, 4)
  assert.equal(valid.missingServicesKey, false)

  const missing = analyzeStackFile('compose', 'version: "3.9"\nnetworks:\n  default:\n')
  assert.equal(missing.missingServicesKey, true)
})

test('analyzeStackFile counts .env variables and detects malformed lines', () => {
  const env = analyzeStackFile('env', '# Comment\n\nPORT=3000\nHOST=localhost\nBROKEN_LINE\n=NO_KEY\n')
  assert.equal(env.variableCount, 2)
  assert.deepEqual(env.invalidLines, [5, 6])
  assert.equal(env.missingServicesKey, false)
})
