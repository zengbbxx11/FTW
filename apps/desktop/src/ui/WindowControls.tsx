import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useHasPendingEdit, useLeave } from './LeaveGuard'

const preference = 'ftw.ui.titlebar'

export function useWindowFrame() {
  const [desktop] = useState(() => isTauri() ? getCurrentWindow() : null)
  const [integrated, setIntegrated] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState('')
  const leave = useLeave()
  const hasPending = useHasPendingEdit()

  useEffect(() => {
    if (!desktop) return
    // Tauri destroys the window after an unprevented close request.
    const listening = desktop.onCloseRequested(event => {
      if (!hasPending()) return
      event.preventDefault()
      leave(() => { void desktop.destroy().catch(() => setFailure('关闭窗口失败，请重试。')) })
    }).catch(() => {
      setFailure('未能启用系统关闭提醒，请先保存编辑再关闭窗口。')
    })
    return () => { void listening.then(stop => stop?.()) }
  }, [desktop, hasPending, leave])

  useEffect(() => {
    if (!desktop) return
    let disposed = false
    let timer = 0
    let serial = 0
    async function initialize() {
      if (!desktop) return
      try {
        const [decorated, full] = await Promise.all([desktop.isDecorated(), desktop.isMaximized()])
        if (disposed) return
        setMaximized(full)
        setIntegrated(!decorated)
        const system = localStorage.getItem(preference) === 'system'
        if (decorated !== system) await desktop.setDecorations(system)
        if (!disposed) setIntegrated(!system)
      } catch {
        setFailure('无法切换窗口标题栏，已保留原有窗口样式。')
      } finally { setBusy(false) }
    }
    function refresh() {
      const request = ++serial
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        desktop?.isMaximized().then(value => { if (!disposed && request === serial) setMaximized(value) })
          .catch(() => { if (!disposed && request === serial) setFailure('暂时无法读取窗口大小。') })
      }, 90)
    }
    void initialize()
    window.addEventListener('resize', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('resize', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [desktop])

  if (!desktop) return null
  async function changeStyle(value: boolean) {
    if (!desktop || busy || value === integrated) return
    setBusy(true)
    try {
      await desktop.setDecorations(!value)
      setIntegrated(value)
      localStorage.setItem(preference, value ? 'integrated' : 'system')
      setFailure('')
    } catch { setFailure('标题栏设置未能保存，请重试。') }
    finally { setBusy(false) }
  }
  const failed = () => setFailure('窗口操作未完成，请重试或在设置中切换到系统标题栏。')
  return {
    integrated, maximized, changeStyle, busy, failure, dismiss: () => setFailure(''),
    minimize: () => desktop.minimize().catch(failed),
    toggle: () => desktop.toggleMaximize().then(() => desktop.isMaximized()).then(setMaximized).catch(failed),
    close: () => {
      if (hasPending()) leave(() => { void desktop.destroy().catch(failed) })
      else void desktop.close().catch(failed)
    },
  }
}

export type WindowFrame = ReturnType<typeof useWindowFrame>

export function WindowControls({ frame }: { frame: NonNullable<WindowFrame> }) {
  const label = frame.maximized ? '还原窗口' : '最大化窗口'
  return <div className="window-controls" role="group" aria-label="窗口控制">
    <button type="button" title="最小化" aria-label="最小化窗口" onClick={frame.minimize}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8.5h12" /></svg>
    </button>
    <button type="button" title={label} aria-label={label} onClick={frame.toggle}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{frame.maximized
        ? <path d="M5.5 5.5v-3h8v8h-3m-8-5h8v8h-8z" />
        : <rect x="2.5" y="2.5" width="11" height="11" rx="1" />}</svg>
    </button>
    <button type="button" title="关闭窗口 · Alt+F4" aria-label="关闭窗口" onClick={frame.close}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" /></svg>
    </button>
  </div>
}
