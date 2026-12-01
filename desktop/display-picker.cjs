const { randomUUID } = require('node:crypto')
const { isAppURL } = require('./protocol.cjs')

/** Chromium's native picker on supported platforms; otherwise offer actual windows and screens. */
function registerDisplayPicker({
  session,
  contents,
  captureAccess,
  capturer,
  ipcMain,
  platform = process.platform,
}) {
  let pending
  function finish(request, source) {
    if (!request || pending !== request) return
    pending = undefined
    clearTimeout(request.timer)
    if (source) {
      request.callback({
        video: source,
        ...(request.audio && platform === 'win32' ? { audio: 'loopback' } : {}),
      })
    } else {
      request.callback(null)
    }
  }

  session.setDisplayMediaRequestHandler(
    async (details, callback) => {
      if (
        contents.isDestroyed() ||
        details.frame !== contents.mainFrame ||
        !details.userGesture ||
        !details.videoRequested ||
        !isAppURL(details.securityOrigin) ||
        !captureAccess.allows(contents, 'display-capture', {
          isMainFrame: true,
          requestingUrl: details.securityOrigin,
        })
      ) {
        callback(null)
        return
      }
      finish(pending, null)
      const request = { id: randomUUID(), callback, sources: [], audio: details.audioRequested, timer: null }
      pending = request
      request.timer = setTimeout(() => finish(request, null), 120000)
      request.timer.unref?.()
      try {
        const sources = await capturer.getSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 184, height: 108 },
          fetchWindowIcons: false,
        })
        if (pending !== request) return
        if (!sources.length || contents.isDestroyed()) {
          finish(request, null)
          return
        }
        request.sources = sources
        contents.send('capture:display-options', {
          id: request.id,
          sources: sources.map((source) => ({
            id: source.id,
            name: source.name,
            thumbnail: source.thumbnail.toDataURL(),
          })),
        })
      } catch {
        finish(request, null)
      }
    },
    { useSystemPicker: true },
  )

  function select(event, id, choice) {
    if (
      event.sender !== contents ||
      event.senderFrame !== contents.mainFrame ||
      !isAppURL(event.senderFrame.url) ||
      pending?.id !== id
    )
      return
    finish(pending, pending.sources.find((source) => source.id === choice) || null)
  }
  function cancel(event) {
    if (
      event.sender === contents &&
      event.senderFrame === contents.mainFrame &&
      isAppURL(event.senderFrame.url)
    ) {
      finish(pending, null)
    }
  }
  ipcMain.on('capture:cancel-display', cancel)
  ipcMain.on('capture:select-display', select)
  contents.on('did-navigate', () => finish(pending, null))
  contents.once('destroyed', () => {
    finish(pending, null)
    ipcMain.removeListener('capture:select-display', select)
    ipcMain.removeListener('capture:cancel-display', cancel)
  })
}
module.exports = { registerDisplayPicker }
