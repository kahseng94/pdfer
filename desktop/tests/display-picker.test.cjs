const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const { registerDisplayPicker } = require('../display-picker.cjs')

test('display capture requires the trusted requesting frame, a user gesture and a source choice', async () => {
  const ipcMain = new EventEmitter(),
    contents = new EventEmitter()
  contents.mainFrame = { url: 'pdfer://app/' }
  contents.isDestroyed = () => false
  let options, handler
  contents.send = (_channel, request) => {
    options = request
  }
  const source = {
    id: 'screen:one',
    name: 'Screen 1',
    thumbnail: { toDataURL: () => 'data:image/png;base64,AQ==' },
  }
  const session = {
    setDisplayMediaRequestHandler: (h, flag) => {
      handler = h
      assert.equal(flag.useSystemPicker, true)
    },
  }
  registerDisplayPicker({
    session,
    contents,
    ipcMain,
    captureAccess: { allows: () => true },
    capturer: { getSources: async () => [source] },
    platform: 'win32',
  })
  const details = {
    frame: contents.mainFrame,
    securityOrigin: 'pdfer://app',
    userGesture: true,
    videoRequested: true,
    audioRequested: true,
  }
  const responses = []
  await handler({ ...details, userGesture: false }, (r) => responses.push(r))
  assert.deepEqual(responses, [null])
  await handler(details, (r) => responses.push(r))
  assert.equal(responses.length, 1)
  ipcMain.emit(
    'capture:select-display',
    { sender: contents, senderFrame: { url: 'https://example.test' } },
    options.id,
    source.id,
  )
  assert.equal(responses.length, 1)
  ipcMain.emit(
    'capture:select-display',
    { sender: contents, senderFrame: contents.mainFrame },
    options.id,
    source.id,
  )
  assert.deepEqual(responses[1], { video: source, audio: 'loopback' })
  contents.emit('destroyed')
})

test('cancelling before native source enumeration finishes never opens a delayed picker', async () => {
  const ipcMain = new EventEmitter()
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'pdfer://app/' },
    isDestroyed: () => false,
    send: () => assert.fail('stale sources'),
  })
  let handler, available
  const session = {
    setDisplayMediaRequestHandler: (h) => {
      handler = h
    },
  }
  registerDisplayPicker({
    session,
    contents,
    ipcMain,
    captureAccess: { allows: () => true },
    capturer: {
      getSources: () =>
        new Promise((resolve) => {
          available = resolve
        }),
    },
  })
  const result = []
  const work = handler(
    { frame: contents.mainFrame, securityOrigin: 'pdfer://app', videoRequested: true, userGesture: true },
    (v) => result.push(v),
  )
  ipcMain.emit('capture:cancel-display', { sender: contents, senderFrame: contents.mainFrame })
  available([{ id: 'screen:test' }])
  await work
  assert.deepEqual(result, [null])
  contents.emit('destroyed')
})
