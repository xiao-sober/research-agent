import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { channels, type AnswerPreview, type DesktopApi } from '../shared/contracts'
import { documentChannels, type DocumentImportProgress } from '../shared/documents'

const desktop: DesktopApi = {
  documents: {
    list: () => ipcRenderer.invoke(documentChannels.list),
    import: () => ipcRenderer.invoke(documentChannels.import),
    importDropped: async (files) => {
      const paths = files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)
      if (!paths.length) return { ok: false, issue: { code: 'input', message: '请从文件资源管理器拖入本地文件。' } }
      return ipcRenderer.invoke(documentChannels.importDropped, paths)
    },
    onImportProgress: (listener) => {
      const update = (_event: IpcRendererEvent, progress: DocumentImportProgress) => listener(progress)
      ipcRenderer.on(documentChannels.importProgress, update)
      return () => { ipcRenderer.removeListener(documentChannels.importProgress, update) }
    },
    page: (id, page) => ipcRenderer.invoke(documentChannels.page, id, page),
    preview: (id, page) => ipcRenderer.invoke(documentChannels.preview, id, page),
    search: (term, id) => ipcRenderer.invoke(documentChannels.search, term, id),
    ocr: (id, page) => ipcRenderer.invoke(documentChannels.ocr, id, page),
    ask: (question, id, previewId, thread) => ipcRenderer.invoke(documentChannels.ask, question, id, previewId, thread),
    answer: (id) => ipcRenderer.invoke(documentChannels.answer, id),
    cite: (id, ref) => ipcRenderer.invoke(documentChannels.cite, id, ref),
  },
  initialize: () => ipcRenderer.invoke(channels.initialize),
  history: (before, term) => ipcRenderer.invoke(channels.history, before, term),
  openHistory: (entry) => ipcRenderer.invoke(channels.openHistory, entry),
  conversation: (kind, id, before) => ipcRenderer.invoke(channels.conversation, kind, id, before),
  saveKey: (key) => ipcRenderer.invoke(channels.saveKey, key),
  setTheme: (theme) => ipcRenderer.invoke(channels.setTheme, theme),
  onAppearanceChanged: (listener) => {
    const update = (_event: IpcRendererEvent, dark: boolean) => listener(dark)
    ipcRenderer.on(channels.appearanceChanged, update)
    return () => { ipcRenderer.removeListener(channels.appearanceChanged, update) }
  },
  onAnswerPreview: (listener) => {
    const update = (_event: IpcRendererEvent, preview: AnswerPreview) => listener(preview)
    ipcRenderer.on(channels.answerPreview, update)
    return () => { ipcRenderer.removeListener(channels.answerPreview, update) }
  },
  search: (query) => ipcRenderer.invoke(channels.search, query),
  read: (url, refresh) => ipcRenderer.invoke(channels.read, url, refresh),
  startResearch: (query, thread) => ipcRenderer.invoke(channels.startResearch, query, thread),
  getResearch: (id) => ipcRenderer.invoke(channels.getResearch, id),
  openCitation: (id, passageId) => ipcRenderer.invoke(channels.openCitation, id, passageId),
  cancel: (operation) => ipcRenderer.invoke(channels.cancel, operation),
  openExternal: (url) => ipcRenderer.invoke(channels.openExternal, url),
}

contextBridge.exposeInMainWorld('desktop', desktop)
