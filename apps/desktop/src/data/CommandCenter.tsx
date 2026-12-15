import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Command } from 'cmdk'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, ListFilter, CornerDownLeft, Layers, Search, X } from 'lucide-react'
import { dateLabel } from '../crm/api'
import { categories, hitKey, icons, MatchText, recordNames, RelatedDestinations, type SearchAction } from './searchDisplay'
import { send, type SearchCategory, type SearchHit } from './api'
import { DataError } from './DataError'
import { useCurrentCommands } from '../ui/workspaceCommands'
import { destinations } from './commandDestinations'

const scopes = Object.keys(categories) as SearchCategory[]
type Scope = SearchCategory | 'actions'

export function CommandCenter({ initial, close, open, all, navigate, create }: {
  initial: 'all' | 'actions'
  close: () => void; open: (hit: SearchHit, keyword: string, category: SearchCategory, action?: SearchAction) => void
  all: (keyword: string, category: SearchCategory, selection: string) => void
  navigate: (kind: string, child?: string) => void; create: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const local = useCurrentCommands()
  const [input, setInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [mode, setMode] = useState<Scope>(initial)
  const [section, setSection] = useState('')
  const [selection, setSelection] = useState('')
  const term = input.trim()
  const onlyActions = mode === 'actions'
  const category = onlyActions ? 'all' : mode
  function scope(next: Scope, group = '') {
    setMode(next)
    setSection(group)
    setSelection('')
    field.current?.focus()
  }
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (onlyActions) return
    const timer = window.setTimeout(() => setKeyword(term), 220)
    return () => window.clearTimeout(timer)
  }, [term, onlyActions])
  const current = !onlyActions && Boolean(term) && keyword === term
  const query = useQuery({
    queryKey: ['global-search', keyword, category, 0], enabled: current,
    queryFn: () => send({ action: 'search', keyword, category, offset: 0 }, 'search'),
  })
  const terms = term.toLowerCase().split(/\s+/)
  function matches(text: string) { return terms.every(part => text.toLowerCase().includes(part)) }
  const groups = [
    ...(local ? [{ label: '当前页面', icon: CornerDownLeft, actions: local.actions, title: local.title }] : []),
    ...destinations.map(group => ({
      label: group.label, icon: group.icon, title: '',
      actions: group.items.map(([label, kind, child, alias]) => ({
        label, alias, run: () => kind === 'new-contact' ? create() : navigate(kind, child || undefined),
      })),
    })),
  ].map(group => ({
    ...group,
    actions: group.actions.filter(action => matches([group.label, action.label, 'alias' in action ? action.alias : ''].join(' ')))
      .map(action => ({ ...action, key: [group.label, action.label].join(':') })),
  }))
  const chosen = groups.some(group => group.label === section) ? section : ''
  const visible = category === 'all' ? groups.filter(group => (!chosen || chosen === group.label) && group.actions.length) : []
  const rows = current ? query.data?.rows.slice(0, 6) ?? [] : []
  const actions = visible.flatMap(group => group.actions)
  const keys = [...rows.map(hitKey), ...actions.map(action => action.key), ...(onlyActions ? [] : ['完整搜索'])]
  const selected = keys.includes(selection) ? selection : keys[0] ?? ''
  const active = rows.find(row => hitKey(row) === selected)
  const count = current ? query.data?.counts[category] : undefined
  function finish(run: () => void) {
    dialog.current?.close()
    close()
    run()
  }
  function expand() { finish(() => all(term, category, active ? hitKey(active) : '')) }
  function visit(row: SearchHit, action?: SearchAction) { finish(() => open(row, keyword, category, action)) }
  return <dialog ref={dialog} aria-label="搜索与命令" className="command-center"
    data-results={rows.length > 0} data-actions={onlyActions} onKeyDownCapture={event => {
      if (event.nativeEvent.isComposing) {
        if (event.key === 'Enter') event.stopPropagation()
        return
      }
      if (event.key === 'F6' && active && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        if (preview.current?.contains(event.target as Node)) field.current?.focus()
        else (preview.current?.querySelector('button') ?? preview.current)?.focus()
        return
      }
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) scope(event.shiftKey ? 'actions' : 'all')
        return
      }
      if (!event.ctrlKey || event.altKey || event.shiftKey) return
      const next = event.key === '6' ? 'actions' : scopes[Number(event.key) - 1]
      if (event.key !== 'Enter' && !next) return
      event.preventDefault()
      event.stopPropagation()
      if (next) scope(next)
      else if (!onlyActions) expand()
    }}
    onCancel={close} onClick={event => { if (event.target === dialog.current) close() }}>
    <Command label="搜索与命令" shouldFilter={false} loop value={selected} onValueChange={setSelection}>
      <div className="command-input">
        {onlyActions ? <ListFilter aria-hidden="true" /> : <Search aria-hidden="true" />}
        <Command.Input ref={field} autoFocus value={input} onValueChange={value => { setInput(value); setSelection('') }} maxLength={160}
          placeholder={onlyActions ? '查找操作或页面，如「邮件 失败」' : '搜索客户、邮件、跟进、文件或输入操作…'} />
        {input && <button type="button" className="text-button" onKeyDown={event => event.stopPropagation()}
          onClick={() => { setInput(''); scope(mode, section) }}>清空</button>}
        <button type="button" className="icon-control" aria-label="关闭命令面板" onKeyDown={event => event.stopPropagation()} onClick={close}><X /></button>
      </div>
      <div className="command-scope" onKeyDown={event => event.stopPropagation()} role="group" aria-label="快速查找范围">
        {scopes.map((key, index) => <button key={key} type="button" aria-pressed={mode === key}
          title={'Ctrl + ' + (index + 1)} onClick={() => scope(key)}>
          {key === 'all' ? '全部' : categories[key]}{current && query.data && <small>{query.data.counts[key]}</small>}
        </button>)}
        <button className="command-only" type="button" aria-pressed={onlyActions} title="Ctrl + 6" onClick={() => scope('actions')}>
          <ListFilter aria-hidden="true" />只查操作
        </button>
      </div>
      <div className="command-body">
        {onlyActions && <nav aria-label="操作分类" className="command-groups" onKeyDown={event => event.stopPropagation()}>
          <button type="button" aria-pressed={!chosen} onClick={() => scope('actions')}><Layers />全部操作</button>
          {groups.map(({ label, icon: Icon, actions }) => <button type="button" key={label} aria-pressed={chosen === label}
            onClick={() => scope('actions', label)}><Icon />{label}<small>{actions.length}</small></button>)}
        </nav>}
        <Command.List key={mode + chosen}>
          {current && query.isError && <DataError error={query.error} />}
          {rows.length > 0 && <Command.Group heading="工作记录">
            {rows.map(row => {
              const Icon = icons[row.category]
              const key = hitKey(row)
              return <Command.Item key={key} value={key} onSelect={() => visit(row)}>
                <Icon aria-hidden="true" /><span><MatchText text={row.title || '（无主题）'} term={term} /></span><small>{recordNames[row.target.record_type]}</small>
              </Command.Item>
            })}
          </Command.Group>}
          {!onlyActions && term && (!current || query.isFetching) && <div role="status">正在搜索…</div>}
          {count === 0 && <div role="status">当前范围未找到记录。</div>}
          {category !== 'all' && !term && <div role="status">输入关键词查找{categories[category]}。</div>}
          {visible.map(({ label, icon: Icon, title, actions }) => <Command.Group key={label} data-local={Boolean(title)} value={label} heading={title ? label + ' · ' + title : label}>
            {actions.map(action => <Command.Item key={action.key} value={action.key} onSelect={() => finish(action.run)}>
              <Icon aria-hidden="true" /><span><MatchText text={action.label} term={term} /></span><ArrowUpRight className="command-go" aria-hidden="true" />
            </Command.Item>)}
          </Command.Group>)}
          {onlyActions && !visible.length && <div role="status">{chosen ? '当前分类没有匹配操作，可切换到全部操作。' : '没有匹配操作，可切换到「全部」查找业务记录。'}</div>}
          {!onlyActions && <Command.Item value="完整搜索" onSelect={expand}>
            <Search aria-hidden="true" />打开完整搜索与预览
          </Command.Item>}
        </Command.List>
        {rows.length > 0 && <aside key={selected} ref={preview} tabIndex={-1} className="command-preview" aria-label="当前记录预览" onKeyDown={event => event.stopPropagation()}>
          {active ? <>
            <div className="command-meta">{recordNames[active.target.record_type]} · {dateLabel(active.occurred_at)}</div>
            <h3><MatchText text={active.title || '（无主题）'} term={term} /></h3>
            {active.detail && <p><MatchText text={active.detail} term={term} /></p>}
            <RelatedDestinations hit={active} open={action => visit(active, action)} />
            {active.preview && <p className="command-excerpt"><MatchText text={active.preview} term={term} /></p>}
          </> : <strong>{actions.find(action => action.key === selected)?.label ?? '完整搜索'}</strong>}
        </aside>}
      </div>
      <div className="command-hints"><span>↑ ↓ 选择 · Enter 打开</span><span className={active ? undefined : 'scope-hint'}>{active ? 'F6 切换预览' : 'Ctrl + 1–6 切换范围'}</span>
        <span>{onlyActions ? 'Ctrl + Shift + K 直达' : 'Ctrl + Enter 完整搜索'}</span></div>
    </Command>
  </dialog>
}
