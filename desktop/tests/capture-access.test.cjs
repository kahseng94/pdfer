const assert = require('node:assert/strict')
const test = require('node:test')
const { createCaptureAccess } = require('../capture-access.cjs')

test('capture grants apply to the requested devices, trusted top-level renderer and current action', () => {
  let clock = 100
  const access = createCaptureAccess(() => clock)
  const app = { getURL: () => 'pdfer://app/' }
  const request = { requestingUrl: 'pdfer://app/', isMainFrame: true, mediaTypes: ['video'] }
  assert.equal(access.allows(app, 'media', request), false)
  const first = access.authorize(app, ['camera'])
  assert.equal(access.allows(app, 'media', request), true)
  assert.equal(access.allows(app, 'media', { ...request, mediaTypes: ['audio','video'] }), false)
  assert.equal(access.allows(app, 'media', { ...request, requestingUrl: 'https://example.test' }), false)
  assert.equal(access.allows(app, 'media', { ...request, isMainFrame: false }), false)
  const second = access.authorize(app, ['display','microphone'])
  access.release(app, first)
  assert.equal(access.allows(app, 'display-capture', request), true)
  assert.equal(access.allows(app, 'media', { ...request, mediaTypes:['audio'] }), true)
  assert.equal(access.allows(app, 'media', request), false)
  clock += 180001
  assert.equal(access.allows(app, 'display-capture', request), false)
  access.release(app, second)
  assert.throws(() => access.authorize(app, ['bluetooth']))
})
