import { ListFind } from '../ui/ListFind'
import { Select } from '../ui/Select'
import { ColorPicker } from '../ui/ColorPicker'
import { colorStyle } from '../ui/colors'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, ArrowDown, ArrowLeft, ArrowUp, Pencil, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { request, type LevelOption } from './api'
import { Empty, Field, Problem } from './components'
import { fieldEntries, fieldKinds, type CustomField, type FieldChoice,
  type FieldDefinition, type FieldKind, type FieldPatch, type FieldValue } from './fieldTypes'

type DraftValues = Record<string, FieldValue | null>
type FieldInputProps = {
  label: string; kind: FieldKind; options: FieldChoice[]
  value: FieldValue | null | undefined; change: (value: FieldValue | null) => void
}

export function useCustomerFields(includeArchived = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['crm-fields', includeArchived],
    queryFn: () => request({ action: 'list_fields', include_archived: includeArchived }, 'fields'),
  })
}

export function FieldInput({ label, kind, options, value, change }: FieldInputProps) {
  if (kind === 'multi_select') {
    const selected = value?.type === 'multi_select' ? value.value : []
    const available = options.filter(option => !option.archived || selected.includes(option.id))
    return <fieldset className="custom-multi"><legend>{label}</legend>
      {available.length === 0 && <small className="muted">请先配置选项。</small>}
      {available.map(option => <label key={option.id}>
        <input type="checkbox" checked={selected.includes(option.id)} onChange={event => {
          const next = event.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id)
          change(next.length ? { type: kind, value: next } : null)
        }} /> <span className="custom-field-value" style={colorStyle(option.color)}>{option.label}{option.archived && '（已归档）'}</span></label>)}
    </fieldset>
  }
  if (kind === 'single_select') {
    const selected = value?.type === kind ? value.value : ''
    return <Field label={label}><Select value={selected} optionColors={Object.fromEntries(options.map(option => [option.id, option.color]))} onChange={event => change(event.target.value ? { type: kind, value: event.target.value } : null)}>
      <option value="">未设置</option>
      {options.filter(option => !option.archived || selected === option.id).map(option =>
        <option key={option.id} value={option.id} disabled={option.archived}>{option.label}{option.archived && '（已归档）'}</option>)}
    </Select></Field>
  }
  if (kind === 'checkbox') {
    const selected = value?.type === kind ? String(value.value) : ''
    return <Field label={label}><Select value={selected} onChange={event =>
      change(event.target.value ? { type: kind, value: event.target.value === 'true' } : null)
    }><option value="">未设置</option><option value="true">是</option><option value="false">否</option></Select></Field>
  }
  if (kind === 'number') {
    return <Field label={label}><input type="number" step="any" value={value?.type === kind ? value.value : ''}
      onChange={event => change(event.target.value === '' ? null : { type: kind, value: event.target.valueAsNumber })} /></Field>
  }
  return <Field label={label}><input type={kind} maxLength={kind === 'url' ? 1000 : 2000} value={value?.type === kind ? value.value : ''}
    onChange={event => change(event.target.value ? { type: kind, value: event.target.value } : null)} /></Field>
}

export function CustomValueInputs({ fields, values, defaults = false, change }: {
  fields: CustomField[]; values: DraftValues; defaults?: boolean
  change: (id: string, value: FieldValue | null) => void
}) {
  return <div className="form-grid">{fields.map(field =>
    <FieldInput key={field.id} label={field.name} kind={field.kind} options={field.options}
      value={field.id in values ? values[field.id] : defaults ? field.default_value : undefined}
      change={value => change(field.id, value)} />)}</div>
}

export function displayFieldValue(field: CustomField, value: FieldValue | null | undefined) {
  if (value == null) return '—'
  if (value.type === 'checkbox') return value.value ? '是' : '否'
  if (value.type === 'single_select' || value.type === 'multi_select') {
    const ids = value.type === 'single_select' ? [value.value] : value.value
    return ids.map(id => {
      const option = field.options.find(option => option.id === id)
      return option ? option.label + (option.archived ? '（已归档）' : '') : '历史选项'
    }).join('、')
  }
  return String(value.value)
}

export function CustomFieldValue({ field, value }: { field: CustomField; value: FieldValue | null | undefined }) {
  if (value == null) return <span>—</span>
  if (value.type === 'single_select' || value.type === 'multi_select') {
    const ids = value.type === 'single_select' ? [value.value] : value.value
    return <span className="custom-field-values">{ids.map(id => {
      const option = field.options.find(item => item.id === id)
      return <span key={id} className="custom-field-value" style={colorStyle(option?.color ?? field.color)}>
        {option ? option.label + (option.archived ? '（已归档）' : '') : '历史选项'}</span>
    })}</span>
  }
  return <span className="custom-field-value" style={colorStyle(field.color)}>{displayFieldValue(field, value)}</span>
}

export function NewCustomerFields({ values, change, manage }: {
  values: DraftValues; change: (id: string, value: FieldValue | null) => void; manage: () => void
}) {
  const fields = useCustomerFields()
  if (fields.isError) return <div>
    <Problem error={fields.error} />
    <button type="button" className="button" onClick={() => void fields.refetch()}>重新读取字段</button>
  </div>
  if (fields.isPending) return <p className="muted" role="status">正在读取自定义属性…</p>
  if (!fields.data.fields.length) return <div className="row-actions editor-empty-fields">
    <p className="muted">尚未配置自定义字段。</p>
    <button type="button" className="button" onClick={manage}>管理自定义字段</button>
  </div>
  return <CustomValueInputs fields={fields.data.fields} values={values} change={change} defaults />
}

export function CustomerFieldPanel({ contactId, archived }: { contactId: string; archived: boolean }) {
  const fields = useCustomerFields()
  const values = useQuery({
    queryKey: ['contact-fields', contactId],
    queryFn: () => request({ action: 'get_field_values', contact_id: contactId }, 'field_values'),
    enabled: Boolean(fields.data?.fields.length),
  })
  const [hideEmpty, setHideEmpty] = useState(false)
  const [editBase, setEditBase] = useState<FieldPatch | null>(null)
  const [activeField, setActiveField] = useState<string | null>(null)
  const [draft, setDraft] = useState<DraftValues>({})
  const cache = useQueryClient()
  const current = values.data?.record
  const visible = fields.data?.fields ?? []
  const persisted: DraftValues = Object.fromEntries(current?.entries.map(entry => [entry.field_id, entry.value]) ?? [])
  const save = useMutation({
    mutationFn: (patch: FieldPatch) => request({ action: 'patch_field_values', patch }, 'saved'),
    onSuccess: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['contact-fields', contactId] }),
        cache.invalidateQueries({ queryKey: ['contact', contactId] }), cache.invalidateQueries({ queryKey: ['contacts'] })])
      setEditBase(null)
      setDraft({})
    },
  })
  if (fields.isError) return <Problem error={fields.error} />
  if (visible.length === 0) return null
  const view = visible.filter(field => field.show_in_details && (!hideEmpty || persisted[field.id] != null))
  const stale = current && editBase && (current.revision !== editBase.expected_revision || current.epoch !== editBase.expected_epoch)
  return <section className="panel">
    <div className="section-heading"><h2>自定义属性</h2>
      {!editBase && <div className="row-actions">
        <label><input type="checkbox" checked={hideEmpty} onChange={event => setHideEmpty(event.target.checked)} /> 隐藏空属性</label>
        {!archived && current && <button className="button" onClick={() => {
          setActiveField(null)
          save.reset()
          setEditBase({ contact_id: contactId, expected_revision: current.revision, expected_epoch: current.epoch, entries: [] })
        }}>编辑属性</button>}
      </div>}
    </div>
    {values.isError && <Problem error={values.error} />}
    {values.isPending && <Empty>正在读取自定义属性…</Empty>}
    {editBase ? <form onSubmit={event => { event.preventDefault(); save.mutate({ ...editBase, entries: fieldEntries(draft) }) }}>
      {stale && <p className="alert warning" role="status">客户已被其他操作更新，当前输入已保留。取消编辑后可读取最新资料。</p>}
      <fieldset disabled={save.isPending}>
        <CustomValueInputs fields={activeField ? visible.filter(field => field.id === activeField) : visible} values={{ ...persisted, ...draft }} change={(id, value) => setDraft(old => ({ ...old, [id]: value }))} />
        {save.isError && <Problem error={save.error} />}
        <div className="form-footer">
          <button className="button" type="button" onClick={() => { setEditBase(null); setDraft({}) }}>取消</button>
          <button className="button primary" disabled={!Object.keys(draft).length || Boolean(stale)}>保存属性</button>
        </div>
      </fieldset>
    </form> : current && (view.length ? <dl className="profile-grid">
      {view.map(field => {
        const value = <CustomFieldValue field={field} value={persisted[field.id]} />
        return <div key={field.id}><dt>{field.name}</dt><dd>{archived ? value : <button type="button" className="text-button"
          aria-label={'编辑 ' + field.name} onClick={() => {
            setActiveField(field.id)
            save.reset()
            setEditBase({ contact_id: contactId, expected_revision: current.revision, expected_epoch: current.epoch, entries: [] })
          }}>{value}</button>}</dd></div>
      })}
    </dl> : <Empty>没有要显示的属性。</Empty>)}
  </section>
}

const accessLabels = { hidden: '普通 Agent 不可见', read: 'Agent 可读', write: 'Agent 可读写' } as const

function CustomerLevelManager() {
  const levels = useQuery({ queryKey: ['customer-level-options'], queryFn: () => request({ action: 'customer_level_options', command: { operation: 'list' } }, 'customer_level_options') })
  const [editing, setEditing] = useState(false)
  return <section className="panel customer-level-settings">
    <div className="section-heading"><h2>客户等级</h2>
      {!editing && <button type="button" className="button" onClick={() => setEditing(true)} disabled={!levels.data}>管理等级选项</button>}</div>
    <p className="muted">等级与重点客户分开维护；你和 Agent 都可以管理等级选项。</p>
    {levels.isError && <Problem error={levels.error} />}
    {levels.data && !editing && <p>{levels.data.options.filter(option => !option.archived).map(option => option.label).join(' · ') || '尚无启用等级'}</p>}
    {levels.data && editing && <CustomerLevelEditor initial={levels.data} latest={levels.data} close={() => setEditing(false)} />}
  </section>
}

function CustomerLevelEditor({ initial, latest, close }: {
  initial: { options: LevelOption[]; revision: number; epoch: string }
  latest: { revision: number; epoch: string }
  close: () => void
}) {
  const [base] = useState(() => ({ revision: initial.revision, epoch: initial.epoch }))
  const [options, setOptions] = useState(() => initial.options.map(option => ({ ...option })))
  const cache = useQueryClient()
  const stale = latest.revision !== base.revision || latest.epoch !== base.epoch
  const save = useMutation({
    mutationFn: () => request({ action: 'customer_level_options', command: { operation: 'save', expected_revision: base.revision, expected_epoch: base.epoch, options } }, 'customer_level_options'),
    onSuccess: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['customer-level-options'] }), cache.invalidateQueries({ queryKey: ['crm-states'] }), cache.invalidateQueries({ queryKey: ['contacts'] })])
      close()
    },
  })
  function move(index: number, direction: number) {
    setOptions(current => {
      const next = [...current]
      const target = index + direction
      if (target >= 0 && target < next.length) [next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }
  function update(index: number, patch: Partial<LevelOption>) {
    setOptions(current => current.map((option, item) => item === index ? { ...option, ...patch } : option))
  }
  return <form onSubmit={event => { event.preventDefault(); save.mutate() }}>
    <p className="muted">停用后已有客户保留原等级；历史选项不会删除。</p>
    {stale && <p className="alert warning" role="status">等级选项已在其他位置修改。当前输入已保留，请取消后重新打开以核对最新选项。</p>}
    <fieldset disabled={save.isPending}>
      {options.map((option, index) => <div className="row-actions" key={option.code ?? `new-${index}`}>
        <Field label={'等级名称 ' + (index + 1)}><input maxLength={80} required value={option.label} onChange={event => update(index, { label: event.target.value })} /></Field>
        <button type="button" className="button" disabled={index === 0} onClick={() => move(index, -1)}>上移</button>
        <button type="button" className="button" disabled={index === options.length - 1} onClick={() => move(index, 1)}>下移</button>
        {option.code ? <button type="button" className="button" onClick={() => update(index, { archived: !option.archived })}>{option.archived ? '恢复' : '停用'}</button>
          : <button type="button" className="button" onClick={() => setOptions(current => current.filter((_, item) => item !== index))}>移除</button>}
        {option.archived && <small>已停用</small>}
      </div>)}
      <div className="row-actions"><button type="button" className="button" disabled={options.length >= 36} onClick={() => setOptions(current => [...current, { code: null, label: '', archived: false }])}>添加等级</button>
        <button type="button" className="button" onClick={close}>取消</button><button className="button primary" disabled={stale}>保存等级</button></div>
      {save.isError && <Problem error={save.error} />}
    </fieldset>
  </form>
}

export function FieldManager({ back, backLabel = '返回客户', initialNew = false, created }: { back: () => void; backLabel?: string; initialNew?: boolean; created?: (id: string) => void }) {
  const fields = useCustomerFields(true)
  const cache = useQueryClient()
  const [edit, setEdit] = useState<CustomField | 'new' | null>(initialNew ? 'new' : null)
  const [showArchived, setShowArchived] = useState(false)
  const [find, setFind] = useState('')
  const [access, setAccess] = useState('')
  const operation = useMutation({
    mutationFn: (data: { id: string; expected_revision: number; direction: -1 | 1 } | { id: string; expected_revision: number; archived: boolean }) =>
      'direction' in data ? request({ action: 'move_field', ...data }, 'saved')
        : request({ action: 'archive_field', ...data }, 'saved'),
    onSuccess: () => Promise.all([cache.invalidateQueries({ queryKey: ['crm-fields'] }),
      cache.invalidateQueries({ queryKey: ['contact-fields'] })]),
  })
  const all = fields.data?.fields ?? []
  const scope = all.filter(field => field.archived === showArchived)
  const filtering = Boolean(access || find.trim())
  const list = scope.filter(field => (!access || field.agent_access === access) &&
    [field.name, fieldKinds[field.kind]].some(text => text.toLowerCase().includes(find.trim().toLowerCase())))
  return <div className="field-workspace">
    <header className="page-heading"><div><h1>客户字段</h1><p>权限适用于普通 Agent。完全自主模式下，本机 Agent 可管理全部客户字段。</p></div><div className="row-actions">
      <button className="button" onClick={back}><ArrowLeft aria-hidden="true" />{backLabel}</button>
      {!edit && <button className="button primary" onClick={() => setEdit('new')}><Plus aria-hidden="true" />新增字段</button>}
    </div></header>
    {!edit && <CustomerLevelManager />}
    <div className="field-manager-layout" data-editing={Boolean(edit)}>
    <section className="panel">
      <div className="section-heading"><h2><SlidersHorizontal aria-hidden="true" />自定义字段</h2>
        <div className="row-actions" role="group" aria-label="字段记录状态">
          <button type="button" className="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>在用字段 · {all.filter(field => !field.archived).length}</button>
          <button type="button" className="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)}><Archive aria-hidden="true" />已归档 · {all.filter(field => field.archived).length}</button>
        </div>
      </div>
      {fields.isError && <Problem error={fields.error} />}
      <div className="row-actions">
        <ListFind label="查找字段名或类型" value={find} change={setFind} count={list.length} total={scope.length} />
        <Select aria-label="按 Agent 权限筛选" value={access} onChange={event => setAccess(event.target.value)}>
          <option value="">全部权限</option>
          {Object.entries(accessLabels).map(([id,label]) => <option value={id} key={id}>{label}</option>)}
        </Select>
        {filtering && <button className="text-button" type="button" onClick={() => { setFind(''); setAccess('') }}>清除筛选</button>}
      </div>
      {filtering && !showArchived && <small className="muted">清除筛选后可调整完整字段顺序。</small>}
      {operation.isError && <Problem error={operation.error} />}
      {fields.isPending && <Empty>正在读取字段…</Empty>}
      {fields.data && (list.length ? <ul className="record-list field-manager-list">{list.map((field, index) => {
        const target = { id: field.id, expected_revision: field.revision }
        return <li key={field.id} data-active={edit !== 'new' && edit?.id === field.id}><div><strong className="custom-field-value" style={colorStyle(field.color)}>{field.name}</strong>
          <small> {fieldKinds[field.kind]} · {accessLabels[field.agent_access]}</small></div>
          <div className="row-actions">
            {!field.archived && <>
              <button className="button" disabled={Boolean(edit)} onClick={() => setEdit(field)}><Pencil aria-hidden="true" />编辑</button>
              <button className="button" aria-label={'上移 ' + field.name} disabled={filtering || operation.isPending || index === 0} onClick={() => operation.mutate({ ...target, direction: -1 })}><ArrowUp aria-hidden="true" />上移</button>
              <button className="button" aria-label={'下移 ' + field.name} disabled={filtering || operation.isPending || index === list.length - 1} onClick={() => operation.mutate({ ...target, direction: 1 })}><ArrowDown aria-hidden="true" />下移</button>
            </>}
            <button className="button" disabled={operation.isPending || Boolean(edit)} onClick={() => operation.mutate({ ...target, archived: !field.archived })}>
              {field.archived ? <><RotateCcw aria-hidden="true" />恢复</> : <><Archive aria-hidden="true" />归档</>}
            </button>
          </div></li>
      })}</ul> : <Empty>{filtering ? '当前范围没有匹配字段。' : showArchived ? '没有已归档字段。' : '尚无自定义字段。'}</Empty>)}
    </section>
    {edit && <DefinitionEditor key={edit === 'new' ? 'new' : edit.id}
      field={edit === 'new' ? undefined : edit} close={() => setEdit(null)} created={created} />}
    </div>
  </div>
}

function DefinitionEditor({ field, close, created }: { field?: CustomField; close: () => void; created?: (id: string) => void }) {
  const [draft, setDraft] = useState<FieldDefinition>(() => ({
    id: field?.id ?? null, expected_revision: field?.revision ?? null, name: field?.name ?? '', kind: field?.kind ?? 'text',
    color: field?.color ?? 'gray', agent_access: field?.agent_access ?? 'write', show_in_details: field?.show_in_details ?? true,
    default_value: field?.default_value ?? null, options: field?.options ?? [],
  }))
  const cache = useQueryClient()
  const save = useMutation({
    mutationFn: () => request({ action: 'save_field', definition: draft }, 'saved'),
    onSuccess: async result => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['crm-fields'] }), cache.invalidateQueries({ queryKey: ['contact-fields'] })])
      if (!field) created?.(result.id)
      close()
    },
  })
  function update<K extends keyof FieldDefinition>(key: K, value: FieldDefinition[K]) {
    setDraft(current => ({ ...current, [key]: value }))
  }
  function updateChoice(id: string, change: Partial<FieldChoice>) {
    setDraft(current => {
      const options = current.options.map(option => option.id === id ? { ...option, ...change } : option)
      let value = current.default_value
      if (change.archived && value?.type === 'single_select' && value.value === id) value = null
      if (change.archived && value?.type === 'multi_select') {
        const choices = value.value.filter(option => option !== id)
        value = choices.length ? { type: 'multi_select', value: choices } : null
      }
      return { ...current, options, default_value: value }
    })
  }
  function moveChoice(index: number, offset: number) {
    const options = [...draft.options]
    const neighbor = index + offset
    if (neighbor < 0 || neighbor >= options.length) return
    const moved = options[index]
    options[index] = options[neighbor]
    options[neighbor] = moved
    update('options', options)
  }
  function submit(event: FormEvent) { event.preventDefault(); save.mutate() }
  return <form className="panel field-definition" onSubmit={submit}>
    <h2>{field ? '编辑字段' : '新增字段'}</h2>
    <fieldset disabled={save.isPending}>
      <div className="form-grid">
        <Field label="字段名称"><input autoFocus value={draft.name} maxLength={96} onChange={event => update('name', event.target.value)} required /></Field>
        <Field label="字段类型"><Select disabled={Boolean(field)} value={draft.kind} onChange={event =>
          setDraft(current => ({ ...current, kind: event.target.value as FieldKind, options: [], default_value: null }))}>
          {Object.entries(fieldKinds).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </Select></Field>
        <Field label="标签颜色"><ColorPicker label="字段标签颜色" preview={draft.name || '字段名称'} value={draft.color} change={value => update('color', value)} /></Field>
        <Field label="普通 Agent 权限"><Select value={draft.agent_access} onChange={event => update('agent_access', event.target.value as keyof typeof accessLabels)}>
          {Object.entries(accessLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </Select></Field>
        <label><input type="checkbox" checked={draft.show_in_details} onChange={event => update('show_in_details', event.target.checked)} /> 在客户详情显示</label>
        <FieldInput label="新客户的默认值" kind={draft.kind} options={draft.options} value={draft.default_value} change={value => update('default_value', value)} />
      </div>
      {(draft.kind === 'single_select' || draft.kind === 'multi_select') && <section className="custom-options">
        <h3>选项</h3>
        {draft.options.map((option,index) => <div className="form-grid" key={option.id}>
          <Field label="选项名称"><input value={option.label} maxLength={80} onChange={event => updateChoice(option.id, { label: event.target.value })} required /></Field>
          <Field label="选项颜色"><ColorPicker label={`${option.label || '选项'}颜色`} preview={option.label || '选项名称'} value={option.color} change={color => updateChoice(option.id, { color })} /></Field>
          <div className="row-actions">
            <button type="button" className="button" disabled={index === 0} onClick={() => moveChoice(index,-1)}>上移</button>
            <button type="button" className="button" disabled={index === draft.options.length - 1} onClick={() => moveChoice(index,1)}>下移</button>
            <button type="button" className="button" onClick={() => updateChoice(option.id, { archived: !option.archived })}>{option.archived ? '恢复选项' : '归档选项'}</button>
          </div>
        </div>)}
        <button type="button" className="button" disabled={draft.options.length >= 36} onClick={() => update('options',
          [...draft.options, { id: crypto.randomUUID(), label: '', color: 'gray', archived: false }])}>添加选项</button>
      </section>}
      {save.isError && <Problem error={save.error} />}
      <div className="form-footer"><button className="button" type="button" onClick={close}>取消</button>
        <button className="button primary">保存字段</button></div>
    </fieldset>
  </form>
}
