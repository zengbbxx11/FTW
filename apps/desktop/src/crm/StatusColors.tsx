import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Palette, RotateCcw, X } from 'lucide-react'
import { colorPair, colorPresets, colorStyle, isHexColor, levelColorPair, levelStatusStyle, statusSurface } from '../ui/colors'
import { request, stages } from './api'
import { ConfirmButton, Problem } from './components'
import './status-colors.css'

const defaults: Record<string, string> = {
  'stage.prospect': 'gray', 'stage.contacted': 'blue', 'stage.replied': 'teal', 'stage.requirements': 'green',
  'stage.quote_sample': '#ccfbf1', 'stage.negotiation': 'orange', 'stage.won': 'green', 'stage.lost': 'rose',
  'stage.paused': 'amber', 'stage.excluded': 'gray',
  'sample.none': 'gray', 'sample.not_sent': 'gray', 'sample.planned': 'amber', 'sample.in_progress': 'teal',
  'sample.in_transit': 'blue', 'sample.evaluating': 'purple', 'sample.passed': 'green', 'sample.complete': 'green',
  'sample.failed': 'rose', 'sample.unknown': 'amber', 'sample.multiple': 'purple', 'sample.archived': 'gray',
  'level.S': 'purple', 'level.A': 'amber', 'level.B': 'blue', 'level.C': 'gray', 'level.D': 'gray',
}

type ColorJob = { id: number; key: string; color: string | null } | { id: number; reset: true }
type ColorState = {
  colors: Record<string, string>; loading: boolean; queryError: unknown; saving: boolean; failure: unknown
  update: (key: string, color: string | null) => void; resetAll: () => void
  retry: () => void; discard: () => void; setPanelOpen: (open: boolean) => void
}
const StatusColorContext = createContext<ColorState | null>(null)

function useStatusColorState() {
  const state = useContext(StatusColorContext)
  if (!state) throw new Error('状态颜色服务不可用。')
  return state
}

export function StatusColorProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient()
  const query = useQuery({ queryKey: ['status-colors'], queryFn: () => request({ action: 'get_status_colors' }, 'status_colors') })
  const [queue, setQueue] = useState<ColorJob[]>([])
  const [failure, setFailure] = useState<unknown>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const sequence = useRef(0)
  const running = useRef(false)
  const colors = useMemo(() => queue.reduce<Record<string, string>>((current, job) => {
    if ('reset' in job) return {}
    if (job.color === null) delete current[job.key]
    else current[job.key] = job.color
    return current
  }, { ...query.data?.colors }), [query.data, queue])

  useEffect(() => {
    if (!query.data || !queue.length || failure || running.current) return
    const job = queue[0]
    running.current = true
    void (async () => {
      try {
        await cache.cancelQueries({ queryKey: ['status-colors'] })
        const result = 'reset' in job
          ? await request({ action: 'save_status_colors', colors: {} }, 'status_colors')
          : await request({ action: 'update_status_color', key: job.key, color: job.color }, 'status_colors')
        cache.setQueryData(['status-colors'], result)
        running.current = false
        setQueue(current => current.filter(item => item.id !== job.id))
      } catch (error) {
        running.current = false
        setFailure(error)
      }
    })()
  }, [cache, failure, query.data, queue])

  useEffect(() => {
    const root = document.documentElement
    const applied: string[] = []
    for (const [key, value] of Object.entries({ ...defaults, ...colors })) {
      const color = key.startsWith('level.') ? levelColorPair(value) : colorPair(value, 'status')
      const name = key.replace('.', '-')
      applied.push(name)
      root.style.setProperty(`--ftw-status-${name}-bg`, color.background)
      root.style.setProperty(`--ftw-status-${name}-text`, color.text)
    }
    return () => {
      for (const name of applied) {
        root.style.removeProperty(`--ftw-status-${name}-bg`)
        root.style.removeProperty(`--ftw-status-${name}-text`)
      }
    }
  }, [colors])

  function update(key: string, color: string | null) {
    const job: ColorJob = { id: ++sequence.current, key, color }
    setQueue(current => [...current.filter((item, index) => 'reset' in item || item.key !== key || (index === 0 && running.current)), job])
  }
  function resetAll() { setQueue(current => [...current, { id: ++sequence.current, reset: true }]) }
  function discard() {
    setQueue([])
    setFailure(null)
    void cache.invalidateQueries({ queryKey: ['status-colors'] })
  }
  const state: ColorState = { colors, loading: query.isPending, queryError: query.error, saving: queue.length > 0 && !failure,
    failure, update, resetAll, retry: () => setFailure(null), discard, setPanelOpen }
  return <StatusColorContext.Provider value={state}>
    {children}
    {Boolean(failure) && !panelOpen && <div className="status-color-notice" role="alert">
      <span>状态颜色未保存。</span><button type="button" className="button" onClick={state.retry}>重试</button>
      <button type="button" className="button" onClick={discard}>恢复已保存颜色</button>
    </div>}
  </StatusColorContext.Provider>
}

type Category = 'level' | 'stage' | 'sample'
type Entry = { key: string; label: string; archived?: boolean }

export function StatusColorSettings() {
  const state = useStatusColorState()
  const setPanelOpen = state.setPanelOpen
  const catalog = useQuery({ queryKey: ['crm-states'], queryFn: () => request({ action: 'state_catalog' }, 'state_catalog'), staleTime: Infinity })
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [category, setCategory] = useState<Category>('level')
  const [selected, setSelected] = useState('')
  const [hexEdit, setHexEdit] = useState<{ key: string; value: string } | null>(null)
  const [focusIndex, setFocusIndex] = useState(0)
  useEffect(() => () => setPanelOpen(false), [setPanelOpen])

  const entries: Record<Category, Entry[]> = {
    level: (catalog.data?.options.filter(option => option.field === 'customer_level') ?? []).map(option => ({ key: `level.${option.code}`, label: option.label, archived: option.archived })),
    stage: Object.entries(stages).map(([code, label]) => ({ key: `stage.${code}`, label })),
    sample: [...(catalog.data?.options.filter(option => option.field === 'sample_status') ?? []), { code: 'unknown', label: '待核对进度', archived: false }]
      .map(option => ({ key: `sample.${option.code}`, label: option.label, archived: option.archived })),
  }
  const active = entries[category].find(item => item.key === selected) ?? entries[category][0]
  const value = active ? state.colors[active.key] ?? defaults[active.key] ?? 'gray' : 'gray'
  const base = colorPair(value, 'status').background
  const pair = category === 'level' ? levelColorPair(value) : colorPair(value, 'status')
  const entered = hexEdit && hexEdit.key === active?.key ? hexEdit.value : base
  function changeCategory(next: Category) { setCategory(next); setSelected(''); setHexEdit(null); setFocusIndex(0) }
  function pick(color: string) { if (active) { state.update(active.key, color.toLowerCase()); setHexEdit(null) } }
  function open() { state.setPanelOpen(true); dialog.current?.showModal() }
  return <>
    <button type="button" className="button" onClick={open}><Palette aria-hidden="true" />状态颜色</button>
    <dialog ref={dialog} className="status-color-dialog" aria-labelledby={title} onClose={() => state.setPanelOpen(false)}>
      <header className="status-color-header"><div><h2 id={title}>状态颜色</h2><p>选择项目和颜色，修改会立即应用并保存。</p></div>
        <button type="button" className="icon-control" aria-label="关闭状态颜色" onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button></header>
      <div className="status-color-content">
        <div className="status-color-categories" role="group" aria-label="颜色分类">
          {([['level', '客户等级'], ['stage', '客户阶段'], ['sample', '样品进度']] as const).map(([key, label]) =>
            <button key={key} type="button" className="button" aria-pressed={category === key} onClick={() => changeCategory(key)}>{label}</button>)}
        </div>
        {state.loading || catalog.isPending ? <p>正在读取颜色设置…</p> : state.queryError || catalog.isError
          ? <Problem error={state.queryError ?? catalog.error} /> : <>
          <p className="status-color-caption">选择要修改的{category === 'level' ? '等级' : category === 'stage' ? '阶段' : '进度'}</p>
          <div className="status-color-items" role="group" aria-label="状态项目">
            {entries[category].map(item => {
              const code = item.key.slice(item.key.indexOf('.') + 1)
              return <button type="button" key={item.key} className="status-color-item" style={statusSurface(category, code)} aria-pressed={item.key === active?.key}
                onClick={() => { setSelected(item.key); setHexEdit(null); setFocusIndex(0) }}>
                <span className="customer-status" data-stage={category === 'stage' ? code : undefined}
                  data-status={category !== 'stage' ? category : undefined} data-value={category !== 'stage' ? code : undefined}
                  style={category === 'level' ? levelStatusStyle(code) : undefined}>{item.label}</span>
                {item.archived && <small>已停用</small>}
              </button>
            })}
          </div>
          {active && <section aria-label={`${active.label}颜色设置`}>
            <div className="status-color-preview"><strong>颜色预览</strong>
              <span className="customer-status" style={{ backgroundColor: pair.background, color: pair.text }}>{active.label}</span></div>
            {(['soft', 'vivid'] as const).map((tone, row) => <div className="status-color-palette" key={tone}>
              <small>{tone === 'soft' ? '柔和' : '鲜明'}</small>
              <div className="status-color-swatches" role="group" aria-label={tone === 'soft' ? '柔和颜色' : '鲜明颜色'}>
                {colorPresets.map((preset, index) => {
                  const color = preset[tone], swatchIndex = row * colorPresets.length + index
                  const isSelected = color.toLowerCase() === base.toLowerCase()
                  return <button type="button" key={preset.label} className="status-color-swatch" style={colorStyle(color, 'status')}
                    aria-label={`${preset.label} · ${tone === 'soft' ? '柔和' : '鲜明'}`} aria-pressed={isSelected} tabIndex={focusIndex === swatchIndex ? 0 : -1}
                    onFocus={() => setFocusIndex(swatchIndex)} onClick={() => pick(color)} onKeyDown={event => {
                      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
                      event.preventDefault()
                      const buttons = Array.from(dialog.current!.querySelectorAll<HTMLButtonElement>('.status-color-swatch'))
                      const current = buttons.indexOf(event.currentTarget)
                      const columns = getComputedStyle(event.currentTarget.parentElement!).gridTemplateColumns.split(' ').length
                      const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -columns : columns
                      buttons[(current + step + buttons.length) % buttons.length]?.focus()
                    }}>{isSelected && <Check aria-hidden="true" />}</button>
                })}
              </div>
            </div>)}
            <div className="status-color-custom"><label>自定义 <input type="color" aria-label={`${active.label}取色器`} value={base} onChange={event => pick(event.target.value)} /></label>
              <label>颜色代码 <input aria-label={`${active.label}颜色代码`} spellCheck={false} maxLength={7} value={entered}
                onChange={event => { const next = event.target.value; setHexEdit({ key: active.key, value: next }); if (isHexColor(next)) state.update(active.key, next.toLowerCase()) }}
                onBlur={() => setHexEdit(null)} /></label>
              <button type="button" className="button" onClick={() => { state.update(active.key, null); setHexEdit(null) }}><RotateCcw aria-hidden="true" />恢复当前默认</button>
            </div>
            <p className="muted">{category === 'level' ? '整个等级按钮随选色变化，文字深浅自动调整。' : '文字颜色自动调整，确保清晰可读。'}</p>
          </section>}
        </>}
        {Boolean(state.failure) && <div className="alert warning" role="alert"><p>颜色未保存，请重试或恢复已保存颜色。</p><Problem error={state.failure} />
          <div className="row-actions"><button type="button" className="button" onClick={state.retry}>重试</button>
            <button type="button" className="button" onClick={state.discard}>恢复已保存颜色</button></div></div>}
      </div>
      <footer className="status-color-footer">
        <ConfirmButton label="恢复客户等级、客户阶段和样品进度的全部默认颜色？已保存的颜色设置将被清除。" disabled={state.loading || Boolean(state.queryError)} onConfirm={state.resetAll}>恢复全部默认</ConfirmButton>
        <span className="muted" role="status">{state.loading ? '读取中…' : state.queryError ? '读取失败' : state.failure ? '未保存' : state.saving ? '保存中…' : '已保存'}</span>
        <button type="button" className="button" onClick={() => dialog.current?.close()}>关闭</button>
      </footer>
    </dialog>
  </>
}
