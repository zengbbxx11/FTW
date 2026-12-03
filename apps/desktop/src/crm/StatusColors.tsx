import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Palette } from 'lucide-react'
import { ColorPicker } from '../ui/ColorPicker'
import { colorPair } from '../ui/colors'
import { ToolPopover, ToolPopoverClose } from '../ui/WorkbenchUI'
import { request, stages } from './api'
import { Problem } from './components'

const defaults: Record<string, string> = {
  'stage.prospect': 'gray', 'stage.contacted': 'blue', 'stage.replied': 'teal', 'stage.requirements': 'green',
  'stage.quote_sample': '#ccfbf1', 'stage.negotiation': 'orange', 'stage.won': 'green', 'stage.lost': 'rose',
  'stage.paused': 'amber', 'stage.excluded': 'gray',
  'sample.none': 'gray', 'sample.not_sent': 'gray', 'sample.planned': 'amber', 'sample.in_progress': 'teal',
  'sample.in_transit': 'blue', 'sample.evaluating': 'purple', 'sample.passed': 'green', 'sample.complete': 'green',
  'sample.failed': 'rose', 'sample.unknown': 'amber', 'sample.multiple': 'purple', 'sample.archived': 'gray',
  'level.A': 'amber', 'level.B': 'blue', 'level.C': 'gray',
}

function useStatusColors() {
  return useQuery({ queryKey: ['status-colors'], queryFn: () => request({ action: 'get_status_colors' }, 'status_colors') })
}

export function StatusColorProvider() {
  const query = useStatusColors()
  useEffect(() => {
    const root = document.documentElement
    for (const [key, fallback] of Object.entries(defaults)) {
      const color = colorPair(query.data?.colors[key] ?? fallback, 'status')
      const name = key.replace('.', '-')
      root.style.setProperty(`--ftw-status-${name}-bg`, color.background)
      root.style.setProperty(`--ftw-status-${name}-text`, color.text)
    }
  }, [query.data])
  return null
}

export function StatusColorSettings() {
  const query = useStatusColors()
  return <ToolPopover label="状态颜色" trigger={<button type="button" className="button"><Palette aria-hidden="true" />状态颜色</button>}>
    {query.isError ? <Problem error={query.error} /> : query.data ? <ColorEditor colors={query.data.colors} /> : <p>正在读取颜色设置…</p>}
  </ToolPopover>
}

function ColorEditor({ colors }: { colors: Record<string, string> }) {
  const [draft, setDraft] = useState(colors)
  const catalog = useQuery({ queryKey: ['crm-states'], queryFn: () => request({ action: 'state_catalog' }, 'state_catalog'), staleTime: Infinity })
  const cache = useQueryClient()
  const save = useMutation({ mutationFn: () => request({ action: 'save_status_colors', colors: draft }, 'status_colors'),
    onSuccess: result => cache.setQueryData(['status-colors'], result) })
  const sample = [...(catalog.data?.options.filter(option => option.field === 'sample_status') ?? []),
    { field: 'sample_status', code: 'unknown', label: '待核对进度', aliases: [] }]
  const entries = [
    ...Object.entries(stages).map(([code, label]) => ({ key: `stage.${code}`, label, group: '客户阶段' })),
    ...sample.map(option => ({ key: `sample.${option.code}`, label: option.label, group: '样品进度' })),
    ...(catalog.data?.options.filter(option => option.field === 'customer_level') ?? [])
      .map(option => ({ key: `level.${option.code}`, label: option.label, group: '客户等级' })),
  ]
  return <div className="status-color-settings"><h2>状态颜色</h2><p className="muted">选项文字不会改变，颜色会随工作台备份。</p>
    <div className="status-color-list">{entries.map(item => <div className="status-color-row" key={item.key}>
      <span><small>{item.group}</small> {item.label}</span>
      <ColorPicker label={`${item.label}颜色`} preview={item.label} context="status" value={draft[item.key] ?? defaults[item.key]}
        change={value => { save.reset(); setDraft(current => ({ ...current, [item.key]: value })) }}
        reset={() => { save.reset(); setDraft(current => { const next = { ...current }; delete next[item.key]; return next }) }} />
    </div>)}</div>
    {save.isError && <Problem error={save.error} />}
    {save.isSuccess && <p role="status">颜色已保存。</p>}
    <div className="row-actions"><button type="button" className="button" onClick={() => { save.reset(); setDraft({}) }}>恢复默认</button>
      <button type="button" className="button primary" disabled={save.isPending} onClick={() => save.mutate()}>保存颜色</button>
      <ToolPopoverClose asChild><button type="button" className="button">关闭</button></ToolPopoverClose></div>
  </div>
}
