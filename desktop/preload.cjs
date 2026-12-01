const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('pdferDesktop', {
  // main.cjs passes this flag when the window has no system title bar.
  titleBar: process.argv.includes('--pdfer-hidden-title-bar') ? 'hidden' : 'native',
  authorizeCapture: (kinds) => {
    if (!navigator.userActivation.isActive) return Promise.reject(new Error('Start capture with the capture button.'))
    return ipcRenderer.invoke('capture:authorize', kinds)
  },
  onDisplaySources: (callback) => subscribe('capture:display-options', callback),
  cancelDisplaySelection: () => ipcRenderer.send('capture:cancel-display'),
  selectDisplaySource: (id, source) => ipcRenderer.send('capture:select-display', id, source),
  releaseCapture: (id) => ipcRenderer.send('capture:release', id),
  markdownPicture: (id, url) => ipcRenderer.invoke('markdown:picture', id, url),
  cancelMarkdownPicture: (id) => ipcRenderer.send('markdown:cancel-picture', id),
  developerRequest: (id, spec) => ipcRenderer.invoke('developer:http', id, spec),
  cancelDeveloperRequest: (id) => ipcRenderer.invoke('developer:cancel-http', id),
  getUpdateState: () => ipcRenderer.invoke('updates:state'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateState: (callback) => subscribe('updates:changed', callback),
  getOcrSetupState: () => ipcRenderer.invoke('ocr:state'),
  installOcr: () => ipcRenderer.invoke('ocr:install'),
  onOcrSetupState: (callback) => subscribe('ocr:changed', callback),
})
