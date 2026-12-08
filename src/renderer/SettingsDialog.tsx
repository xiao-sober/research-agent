import { KeyRound, Monitor, Moon, Settings2, Sun, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ThemeMode } from '../shared/contracts'
import { issueLabel, request } from './presentation'

interface Props {
  configured: boolean
  theme: ThemeMode
  onTheme: (theme: ThemeMode, dark: boolean) => void
  onClose: () => void
  onSaved: () => void
}

const themes = [
  { value: 'light', label: '亮色', Icon: Sun },
  { value: 'dark', label: '暗色', Icon: Moon },
  { value: 'system', label: '跟随设备', Icon: Monitor },
] as const

export function SettingsDialog({ configured, theme, onTheme, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [themePending, setThemePending] = useState(false)
  const [themeError, setThemeError] = useState('')

  useEffect(() => {
    dialog.current?.showModal()
    if (!configured) input.current?.focus()
  }, [])

  async function chooseTheme(value: ThemeMode) {
    setThemePending(true)
    setThemeError('')
    const result = await request(() => window.desktop.setTheme(value))
    if (result.ok) onTheme(result.data.theme, result.data.dark)
    else setThemeError(issueLabel(result.issue))
    setThemePending(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const field = input.current
    if (pending || !field) return
    setPending(true)
    setError('')
    const response = await request(() => window.desktop.saveKey(field.value))
    if (response.ok) {
      field.value = ''
      onSaved()
      dialog.current?.close()
    } else {
      setError(issueLabel(response.issue))
      setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="settings" closedby={pending || themePending ? 'none' : 'any'} aria-labelledby="settings-title" onClose={onClose}
      onCancel={(event) => { if (pending) event.preventDefault() }}>
      <div className="dialog-heading">
        <span className="dialog-icon"><Settings2 size={20} /></span>
        <button type="button" className="icon-button" disabled={pending} aria-label="关闭设置" onClick={() => dialog.current?.close()}><X size={19} /></button>
      </div>
      <h2 id="settings-title">设置</h2>
      <fieldset className="theme-panel" disabled={themePending || pending}>
        <legend>外观</legend>
        <div className="theme-options">
          {themes.map(({ value, label, Icon }) => <label className="theme-option" key={value}>
            <input className="visually-hidden" type="radio" name="appearance" value={value} checked={theme === value}
              onChange={() => void chooseTheme(value)} />
            <span className={`theme-sample ${value}`} aria-hidden="true"><i /><i /><i /></span>
            <span><Icon size={16} /> {label}</span>
          </label>)}
        </div>
        {themeError && <p className="field-error" role="alert">{themeError}</p>}
      </fieldset>
      <form onSubmit={save}>
        <h3 className="settings-subtitle"><KeyRound size={16} /> DeepSeek API</h3>
        <p>{configured ? '已在本机保存密钥。输入新密钥可以替换。' : '配置密钥后可联网搜索、研究与识字。'}</p>
        <label htmlFor="api-key">API Key</label>
        <input ref={input} id="api-key" name="research-agent-api-key" type="password" placeholder="sk-…"
          autoComplete="off" spellCheck={false} required disabled={pending} aria-describedby="key-hint" />
        <span id="key-hint">使用 Windows 加密保存到本机。</span>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="plain-button" disabled={pending} onClick={() => dialog.current?.close()}>完成</button>
          <button className="primary-button" type="submit" disabled={pending || themePending}>{pending ? '正在保存…' : '保存 API Key'}</button>
        </div>
      </form>
    </dialog>
  )
}
