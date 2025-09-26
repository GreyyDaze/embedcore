import { contextBridge } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {
  parseProject: (projectPath?: string) => electronAPI.ipcRenderer.invoke('parse-project', projectPath),
  onRequestOpenProject: (cb: () => void) => {
    electronAPI.ipcRenderer.removeAllListeners('request-open-project')
    electronAPI.ipcRenderer.on('request-open-project', () => cb())
  },
  getLastProjectRoot: () => electronAPI.ipcRenderer.invoke('get-last-project-root'),
  readFileTree: (projectPath?: string) => electronAPI.ipcRenderer.invoke('read-file-tree', projectPath),
  getModuleGraph: (projectPath?: string) => electronAPI.ipcRenderer.invoke('get-module-graph', projectPath)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
