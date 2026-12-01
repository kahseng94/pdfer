const { randomUUID } = require('node:crypto')
const { isAppURL } = require('./protocol.cjs')

/** A short-lived grant covers the native requests resulting from one capture button. */
function createCaptureAccess(now = Date.now) {
  const grants = new WeakMap()
  function authorize(contents, kinds) {
    if (!Array.isArray(kinds) || !kinds.length || !kinds.every(kind => ['camera', 'microphone', 'display'].includes(kind))) {
      throw new Error('Choose the devices for this capture.')
    }
    const id = randomUUID()
    grants.set(contents, { id, kinds: new Set(kinds), expires: now() + 180000 })
    return id
  }
  function allows(contents, permission, details) {
    if (!contents || !details?.isMainFrame || !isAppURL(contents.getURL()) ||
        !isAppURL(details.requestingUrl || details.securityOrigin || '')) return false
    const grant = grants.get(contents)
    if (!grant || grant.expires <= now()) return false
    if (permission === 'display-capture') return grant.kinds.has('display')
    if (permission !== 'media') return false
    const requested = details.mediaTypes || (details.mediaType ? [details.mediaType] : [])
    return requested.length > 0 && requested.every(kind =>
      (kind === 'audio' && grant.kinds.has('microphone')) || (kind === 'video' && grant.kinds.has('camera')))
  }
  function release(contents, id) {
    if (grants.get(contents)?.id === id) grants.delete(contents)
  }
  return { authorize, allows, release, clear: contents => grants.delete(contents) }
}
module.exports = { createCaptureAccess }
