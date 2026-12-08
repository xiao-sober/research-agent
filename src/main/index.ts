import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, shell } from 'electron'
import { mkdirSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WorkspaceStore } from '../database/store'
import { AppError, type FetchTransport } from '../providers/deepseek/client'
import { DeepSeekFlash } from '../providers/deepseek/flash'
import { DeepSeekOcr } from '../providers/deepseek/ocr'
import { DeepSeekWeb } from '../providers/deepseek/web'
import { channels, isThemeMode, type Result } from '../shared/contracts'
import { documentChannels, type DocumentImportProgress } from '../shared/documents'
import { Workspace, parseLink } from './workspace'

const rendererPath = join(__dirname, 'renderer', 'index.html')
const rendererUrl = pathToFileURL(rendererPath).href
const userDataOverride = app.commandLine.getSwitchValue('user-data-dir')
const dataPath = userDataOverride ? resolve(userDataOverride) :
  join(app.getPath('appData'), app.isPackaged ? 'Research Agent' : 'Research Agent Dev')

mkdirSync(dataPath, { recursive: true })
app.setPath('userData', dataPath)
app.setAppUserModelId('com.researchagent.desktop')

let mainWindow: BrowserWindow | undefined
let store: WorkspaceStore | undefined
let workspace: Workspace | undefined
let quitting = false

function windowColors() {
  return nativeTheme.shouldUseDarkColors ? { color: '#1c2127', symbolColor: '#e5eaf0', height: 46 }
    : { color: '#ffffff', symbolColor: '#27343d', height: 46 }
}

function register<T>(channel: string, action: (...args: unknown[]) => T | Promise<T>) {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<T>> => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame?.url !== rendererUrl || event.senderFrame.parent) {
      return { ok: false, issue: { code: 'local', message: '请求来源无效。' } }
    }
    try {
      return { ok: true, data: await action(...args) }
    } catch (error) {
      const issue = error instanceof AppError ? error.issue : { code: 'local' as const, message: '本机操作未完成，请重试。' }
      return { ok: false, issue }
    }
  })
}

async function start() {
  store = new WorkspaceStore(join(dataPath, 'workspace.sqlite'))
  const preferences = store
  nativeTheme.themeSource = preferences.theme()
  store.interruptResearch()
  store.documents.interruptOcr()
  const documentPath = join(dataPath, 'documents')
  mkdirSync(documentPath, { recursive: true })
  const transport: FetchTransport = (url, init) => net.fetch(url, init)
  const service = new Workspace(store, new DeepSeekWeb(transport), new DeepSeekFlash(transport), documentPath, new DeepSeekOcr(transport), (preview) => {
    if (!quitting && mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(channels.answerPreview, preview)
  })
  workspace = service
  const publishImportProgress = (progress: DocumentImportProgress) => {
    if (!quitting && mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(documentChannels.importProgress, progress)
  }

  register(channels.initialize, () => ({ ...service.initialize(), dark: nativeTheme.shouldUseDarkColors }))
  register(channels.history, (before, term) => service.history(before, term))
  register(channels.openHistory, (entry) => service.openHistory(entry))
  register(channels.conversation, (kind, id, before) => service.conversation(kind, id, before))
  register(channels.saveKey, (key) => service.saveKey(key))
  register(channels.setTheme, (theme) => {
    if (!isThemeMode(theme)) throw new AppError({ code: 'input', message: '请选择有效的主题。' })
    preferences.saveTheme(theme)
    nativeTheme.themeSource = theme
    return { theme, dark: nativeTheme.shouldUseDarkColors }
  })
  register(channels.search, (query) => service.search(query))
  register(channels.read, (url, refresh) => service.read(url, refresh))
  register(channels.startResearch, (query, thread) => service.startResearch(query, thread))
  register(channels.getResearch, (id) => service.getResearch(id))
  register(channels.openCitation, (id, passageId) => service.openCitation(id, passageId))
  register(channels.cancel, (operation) => service.cancel(operation))
  register(channels.openExternal, async (url) => {
    await shell.openExternal(parseLink(url))
    return true
  })
  register(documentChannels.list, () => service.documents.list())
  register(documentChannels.import, async () => {
    const selection = await dialog.showOpenDialog(mainWindow!, {
      title: '导入本地文档', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '支持的文档和图片', extensions: ['txt', 'md', 'markdown', 'pdf', 'png', 'jpg', 'jpeg', 'webp'] }],
    })
    return service.documents.importFiles(selection.filePaths, publishImportProgress)
  })
  register(documentChannels.importDropped, (paths) => {
    if (!Array.isArray(paths) || !paths.every((path): path is string => typeof path === 'string' && isAbsolute(path))) {
      throw new AppError({ code: 'input', message: '拖入的文件路径无效。' })
    }
    return service.documents.importFiles(paths, publishImportProgress)
  })
  register(documentChannels.page, (id, page) => service.documents.page(id, page))
  register(documentChannels.preview, (id, page) => service.documents.preview(id, page))
  register(documentChannels.search, (term, id) => service.documents.search(term, id))
  register(documentChannels.ocr, (id, page) => service.documents.ocr(id, page))
  register(documentChannels.ask, (question, id, previewId, thread) => service.askDocument(question, id, previewId, thread))
  register(documentChannels.answer, (id) => service.documents.answer(id))
  register(documentChannels.cite, (id, evidenceId) => service.documents.cite(id, evidenceId))

  Menu.setApplicationMenu(null)
  mainWindow = new BrowserWindow({
    title: 'Research Agent',
    width: 1400,
    height: 920,
    minWidth: 580,
    minHeight: 480,
    backgroundColor: windowColors().color,
    titleBarStyle: 'hidden',
    titleBarOverlay: windowColors(),
    roundedCorners: true,
    icon: app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'packaging', 'windows', 'icon.ico'),
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  mainWindow.webContents.session.setPermissionCheckHandler(() => false)
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  const refreshAppearance = () => {
    mainWindow?.setTitleBarOverlay(windowColors())
    mainWindow?.setBackgroundColor(windowColors().color)
    mainWindow?.webContents.send(channels.appearanceChanged, nativeTheme.shouldUseDarkColors)
  }
  nativeTheme.on('updated', refreshAppearance)
  mainWindow.on('closed', () => {
    nativeTheme.removeListener('updated', refreshAppearance)
    mainWindow = undefined
  })
  await mainWindow.loadFile(rendererPath)
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore()
    mainWindow?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => { quitting = true })
  app.on('will-quit', () => { workspace?.shutdown(); store?.close() })
  void app.whenReady().then(start).catch((error: unknown) => {
    if (quitting) return
    const detail = error instanceof Error ? error.message : '初始化未完成。'
    console.error('Research Agent startup failed.', detail)
    dialog.showErrorBox('Research Agent 启动失败', `${detail}\n工作区 ${dataPath}`)
    app.exit(1)
  })
} else {
  app.quit()
}
