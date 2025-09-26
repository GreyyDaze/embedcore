import { app, shell, BrowserWindow, ipcMain, dialog, Menu } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { parseStm32Project } from './parsers/stm32'
import { parseArduinoProject } from './parsers/arduino'
import { parseEsp32Project } from './parsers/esp32'
import { Topology, mergeTopologies, ModuleGraph } from '../shared/schemas'
import { detectConflicts, Conflict } from './conflict-detector'
import { analyzeProjectDependencies } from './dependency-analyzer'
import fg from 'fast-glob'
import fs from 'fs'

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  let lastProjectRoot: string | null = null

  ipcMain.handle('parse-project', async (_evt, projectPath?: string): Promise<{topology: Topology, conflicts: Conflict[]} | null> => {
    try {
      let root = projectPath
      if (!root) {
        const res = await dialog.showOpenDialog({ properties: ['openDirectory'] })
        if (res.canceled || res.filePaths.length === 0) return null
        root = res.filePaths[0]
      }
      lastProjectRoot = root
      let topo: Topology = { components: [], connections: [] }
      topo = mergeTopologies(topo, parseStm32Project(root))
      topo = mergeTopologies(topo, parseArduinoProject(root))
      topo = mergeTopologies(topo, parseEsp32Project(root))
      
      // Detect conflicts
      const conflicts = detectConflicts(topo)
      
      return { topology: topo, conflicts }
    } catch (e) {
      console.error('parse-project failed', e)
      return null
    }
  })

  ipcMain.handle('get-last-project-root', async (): Promise<string | null> => {
    return lastProjectRoot
  })

  ipcMain.handle('read-file-tree', async (_evt, projectPath?: string): Promise<any | null> => {
    try {
      const root = projectPath ?? lastProjectRoot
      if (!root) return null
      const entries = await fg(['**/*'], { cwd: root, dot: false, onlyFiles: false, markDirectories: true })
      type Node = { name: string; path: string; type: 'file' | 'dir'; children?: Node[] }
      const tree: Node = { name: root.split(/[\\/]/).pop() || 'project', path: root, type: 'dir', children: [] }
      const pathToNode = new Map<string, Node>([[root, tree]])
      for (const entry of entries) {
        const full = join(root, entry.replace(/\/+/g, '/'))
        const isDir = full.endsWith('/') || fs.existsSync(full) && fs.statSync(full).isDirectory()
        const parts = entry.replace(/\/+/g, '/').replace(/\/$/, '').split('/')
        let cur = tree
        let curPath = root
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i]
          const nextPath = join(curPath, part)
          let child = (cur.children || []).find((c) => c.path === nextPath)
          if (!child) {
            child = {
              name: part,
              path: nextPath,
              type: i === parts.length - 1 ? (isDir ? 'dir' : 'file') : 'dir',
              children: []
            }
            cur.children = cur.children || []
            cur.children.push(child)
          }
          cur = child
          curPath = nextPath
        }
      }
      return tree
    } catch (e) {
      console.error('read-file-tree failed', e)
      return null
    }
  })

  ipcMain.handle('get-module-graph', async (_evt, projectPath?: string): Promise<ModuleGraph | null> => {
    try {
      const root = projectPath ?? lastProjectRoot
      if (!root) {
        console.log('No project root for module graph')
        return null
      }
      console.log('Analyzing dependencies for:', root)
      const result = analyzeProjectDependencies(root)
      console.log('Module graph result:', result)
      return result
    } catch (e) {
      console.error('get-module-graph failed', e)
      return null
    }
  })

  createWindow()

  // Application menu with File > Open Project...
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Project…',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            const win = BrowserWindow.getFocusedWindow()
            if (win) {
              win.webContents.send('request-open-project')
            }
          }
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' as const },
    { role: 'viewMenu' as const }
  ]
  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
