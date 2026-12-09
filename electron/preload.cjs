const { contextBridge, ipcRenderer } = require('electron/renderer')

contextBridge.exposeInMainWorld('desktopBluetooth', {
  bind: (preferredId) => ipcRenderer.invoke('bluetooth:bind', preferredId),
  reconnect: (id) => ipcRenderer.invoke('bluetooth:reconnect', id),
  selectDevice: (id) => ipcRenderer.invoke('bluetooth:select', id),
  cancelSelection: () => ipcRenderer.invoke('bluetooth:cancel'),
  send: (command) => ipcRenderer.invoke('bluetooth:send', command),
  forget: () => ipcRenderer.invoke('bluetooth:forget'),
  getState: () => ipcRenderer.invoke('bluetooth:state'),
  onDevices: (listener) => {
    const handler = (_event, devices) => listener(devices)
    ipcRenderer.on('bluetooth:devices', handler)
    return () => ipcRenderer.removeListener('bluetooth:devices', handler)
  },
  onConnection: (listener) => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('bluetooth:connection', handler)
    return () => ipcRenderer.removeListener('bluetooth:connection', handler)
  },
})

contextBridge.exposeInMainWorld('codexIntegration', {
  getStatus: () => ipcRenderer.invoke('codex:integration-status'),
  getLastState: () => ipcRenderer.invoke('codex:last-state'),
  setInstalled: (installed) => ipcRenderer.invoke('codex:set-integration', installed),
  setAntigravityInstalled: (installed) => ipcRenderer.invoke('codex:set-antigravity-integration', installed),
  setClaudeInstalled: (installed) => ipcRenderer.invoke('codex:set-claude-integration', installed),
  configure: (settings) => ipcRenderer.invoke('codex:configure', settings),
  onStatus: (listener) => {
    const handler = (_event, status) => listener(status)
    ipcRenderer.on('codex:status', handler)
    return () => ipcRenderer.removeListener('codex:status', handler)
  },
})

contextBridge.exposeInMainWorld('desktopApp', {
  getSettings: () => ipcRenderer.invoke('app:settings'),
  updateSettings: (settings) => ipcRenderer.invoke('app:update-settings', settings),
  checkForUpdates: () => ipcRenderer.invoke('app:check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('app:download-update'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onUpdateStatus: (listener) => {
    const handler = (_event, status) => listener(status)
    ipcRenderer.on('app:update-status', handler)
    return () => ipcRenderer.removeListener('app:update-status', handler)
  },
})
