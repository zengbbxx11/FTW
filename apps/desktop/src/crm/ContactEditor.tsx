import { usePendingEdit } from '../ui/LeaveGuard'
import { Select } from '../ui/Select'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { dateInput, findState, fromDateInput, methodKinds, request, stages, type Contact, type ContactInput, type Duplicate, type Interest, type Method, type MethodKind, type Stage, type StateOption } from './api'
import { ConfirmButton, Duplicates, Field, Problem } from './components'
import { FieldManager, NewCustomerFields } from './Fields'
import { fieldEntries, type FieldValue } from './fieldTypes'
import { type CellTarget } from './viewTypes'
import { CustomerIcon } from './CustomerIcon'
import { useOrders } from './Orders'
import { textFields, useStateCatalog } from './contactState'

const ContactReview = lazy(() => import('./ContactReview').then(module => ({ default: module.ContactReview })))

const blank: ContactInput = {
  display_name: '', company_name: '', country_region: '', customer_type: '', customer_source: '', customer_level: '',
  stage: 'prospect', first_contact_channel: '', primary_language: '', main_need: '', sample_status: '',
  bulk_order_status: '', first_contact_at: null, last_contact_at: null, website_url: '', alibaba_buyer_id: '',
  notes: '', methods: [], interests: [],
}


const editorGroups = {
  basic: '基本信息', channels: '联系方式', business: '业务状态', interests: '产品兴趣',
  custom: '自定义属性', notes: '备注与需求',
} as const
export type EditorGroup = keyof typeof editorGroups

function revealEditorSection(id: string) {
  const section = document.getElementById(id)
  if (!section) return
  if (section instanceof HTMLDetailsElement) section.open = true
  section.scrollIntoView({ block: 'start' })
  section.focus({ preventScroll: true })
}

export type CompanyIdentity = Pick<ContactInput, 'company_name' | 'country_region'>

export function ContactEditor({ record, saved, cancel, initialGroup = 'basic', initialCompany, companyProfile, initialInput, submitNew }: {
  record?: Contact; saved: (id: string) => void; cancel: () => void; initialGroup?: EditorGroup; initialCompany?: CompanyIdentity
  companyProfile?: CellTarget
  initialInput?: Partial<ContactInput>
  submitNew?: (input: ContactInput, entries: ReturnType<typeof fieldEntries>, confirmedRelationship: boolean) =>
    Promise<{ kind: 'saved'; id: string } | { kind: 'duplicates'; matches: Duplicate[] }>
}) {
  const [input, setInput] = useState(record?.input ?? { ...blank, ...initialCompany, ...initialInput })
  const [original, setOriginal] = useState(input)
  const [group, setGroup] = useState<EditorGroup>(initialGroup)
  const [review, setReview] = useState<'all' | 'changes'>()
  const [managingFields, setManagingFields] = useState(false)
  const header = useRef<HTMLDivElement>(null)
  const discard = useRef<HTMLDialogElement>(null)
  const sectionPrefix = useId()
  const [custom, setCustom] = useState<Record<string, FieldValue | null>>({})
  const [confirmedRelationship, setConfirmedRelationship] = useState(false)
  const [base, setBase] = useState(() => record && { revision: record.record_revision, epoch: record.data_epoch })
  const changed = record && base && (record.record_revision !== base.revision || record.data_epoch !== base.epoch)
  const catalog = useStateCatalog()
  const existingOrders = useOrders(record?.id ?? '', true)
  const managed = ['sample_status', 'bulk_order_status'].filter(key =>
    existingOrders.data?.orders.some(row => row.input.kind === (key === 'sample_status' ? 'sample' : 'bulk')))
  const [duplicate, setDuplicate] = useState<Duplicate[]>([])
  const cache = useQueryClient()
  const mutation = useMutation({
    mutationFn: (allow: boolean) => submitNew
      ? submitNew(input, fieldEntries(custom), confirmedRelationship)
      : request(record && base
      ? { action: 'save_contact_checked', id: record.id, input, allow_duplicate: allow, expected_revision: base.revision, expected_epoch: base.epoch }
      : { action: 'create_contact_with_fields', input, allow_duplicate: allow, entries: fieldEntries(custom), company: companyProfile, confirmed_relationship: confirmedRelationship }, 'saved', 'duplicates'),
    onSuccess: async result => {
      if (result.kind === 'duplicates') { setDuplicate(result.matches); return }
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact', result.id] }),
        cache.invalidateQueries({ queryKey: ['lead'] }),
      ])
      saved(result.id)
    },
  })
  const update = <K extends keyof ContactInput>(key: K, value: ContactInput[K]) => {
    setDuplicate([])
    setInput(current => ({ ...current, [key]: value }))
  }
  const updateMethod = (index: number, changes: Partial<Method>) => {
    const next = { ...input.methods[index], ...changes }
    update('methods', input.methods.map((method, position) => position === index ? next
      : next.is_primary && method.kind === next.kind ? { ...method, is_primary: false } : method))
  }
  const updateInterest = (index: number, changes: Partial<Interest>) =>
    update('interests', input.interests.map((interest, position) => position === index ? { ...interest, ...changes } : interest))

  const differs = (...fields: (keyof ContactInput)[]) => fields.some(key =>
    input[key] !== original[key] && JSON.stringify(input[key]) !== JSON.stringify(original[key]))
  const modified: Record<EditorGroup, boolean> = {
    basic: confirmedRelationship || differs('display_name', 'company_name', 'country_region', 'stage', 'customer_level', 'customer_source'),
    channels: differs('methods', 'website_url', 'primary_language'),
    business: differs('customer_type', 'first_contact_channel', 'sample_status', 'bulk_order_status', 'alibaba_buyer_id', 'first_contact_at', 'last_contact_at'),
    interests: differs('interests'),
    custom: Object.keys(custom).length > 0,
    notes: differs('main_need', 'notes'),
  }
  const dirty = Object.values(modified).some(Boolean)
  usePendingEdit('客户资料', dirty, mutation.isPending)
  const gaps = [
    ...(!input.display_name.trim() ? [{ group: 'basic' as const, label: '客户名称' }] : []),
    ...input.methods.flatMap((method, index) => !method.value.trim() ? [{ group: 'channels' as const, label: methodKinds[method.kind] + '账号', index }] : []),
    ...input.interests.flatMap((item, index) => !item.product_text.trim() ? [{ group: 'interests' as const, label: '产品型号或品类', index }] : []),
  ]
  function focusField(key: EditorGroup, index = 0) {
    setGroup(key)
    const section = document.getElementById(sectionPrefix + key)
    if (section instanceof HTMLDetailsElement) section.open = true
    const field = section?.querySelectorAll<HTMLInputElement>('input[data-required-field]')[index]
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: 'center' })
  }
  function focusGap(gap: typeof gaps[number]) {
    focusField(gap.group, 'index' in gap ? gap.index : 0)
  }
  function expandSections(open: boolean) {
    header.current?.closest('form')?.querySelectorAll<HTMLDetailsElement>('details.editor-section')
      .forEach(section => { section.open = open })
  }
  function cancelEdit() {
    if (!mutation.isPending) {
      if (dirty) discard.current?.showModal()
      else cancel()
    }
  }
  function goTo(item: EditorGroup) {
    setGroup(item)
    revealEditorSection(sectionPrefix + item)
  }
  function addMethod(kind: MethodKind) {
    update('methods', [...input.methods, { kind, value: '', label: '',
      is_primary: !input.methods.some(method => method.kind === kind), is_verified: false }])
    requestAnimationFrame(() => focusField('channels', input.methods.length))
  }
  useEffect(() => {
    const bar = header.current
    const editor = bar?.parentElement
    if (!bar || !editor) return
    const measure = () => editor.style.setProperty('--editor-header-height', bar.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (initialGroup === 'basic') return
    const frame = requestAnimationFrame(() => revealEditorSection(sectionPrefix + initialGroup))
    return () => cancelAnimationFrame(frame)
  }, [initialGroup, sectionPrefix])
  function fieldsFor(keys: Array<typeof textFields[number][0]>) {
    return keys.map(key => {
      const label = textFields.find(([field]) => field === key)![1]
      const hasOrder = managed.includes(key)
      return <Field key={key} label={label} className={'edit-' + key}>
        {hasOrder ? <><input readOnly value="由单据汇总，请在具体单据中修改" /><small>原有客户字段作为历史信息保留。</small></> : <>
        {initialCompany && !companyProfile && (key === 'company_name' || key === 'country_region') ? <input readOnly value={input[key]} /> : catalog.some(option => option.field === key)
          ? <StateSelect field={key} catalog={catalog} value={input[key]} change={value => update(key, value)} />
          : <input type={key === 'website_url' ? 'url' : 'text'} value={input[key]} onChange={event => update(key, event.target.value)} />}
        {key === 'customer_source' && <small>在哪里发现这位客户，例如展会或平台。</small>}
        {key === 'first_contact_channel' && <small>首次通过什么渠道联系，例如邮件或电话。</small>}
        {key === 'customer_level' && <small>等级由你或 Agent 维护；重点客户由你单独标记。</small>}
        </>}
      </Field>
    })
  }

  return <>
  <form className="contact-editor" onSubmit={event => { event.preventDefault(); if (gaps.length) focusGap(gaps[0]); else mutation.mutate(false) }}
    onKeyDown={event => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f' &&
          !event.nativeEvent.isComposing && !event.defaultPrevented && !(event.target as HTMLElement).closest('.confirmation, [role="listbox"]')) {
        event.stopPropagation()
        event.preventDefault()
        if (!mutation.isPending) setReview('all')
      }
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !(event.target as HTMLElement).closest('.confirmation')) {
        event.stopPropagation()
        event.preventDefault()
        cancelEdit()
      }
    }}
    onInvalidCapture={event => {
      const details = (event.target as HTMLElement).closest('details')
      if (details) details.open = true
    }}>
    <div ref={header} className="contact-editor-status"><header className="page-heading contact-editor-heading">
      <div><h1>{record ? '编辑客户' : '新增客户'}</h1>
        <p>{record ? record.input.display_name : '先填写基本信息，联系方式和其他资料可随时补充。'}</p></div>
      <div className="row-actions">
        <button type="button" className="button" aria-keyshortcuts="Control+F" title="定位字段与核对输入 · Ctrl + F"
          disabled={mutation.isPending} onClick={() => setReview(dirty ? 'changes' : 'all')}>
          <CustomerIcon name={dirty ? 'note' : 'search'} />{dirty ? '核对修改' : '定位字段'}
        </button>
        {dirty && <span className="edit-state" role="status">{mutation.isPending ? '正在保存' : '未保存'}</span>}
        {!!gaps.length && <button type="button" className="text-button" disabled={mutation.isPending} onClick={() => focusGap(gaps[0])}>
          {gaps.length} 项待填写 · {gaps[0].label}
        </button>}
        <button className="button" type="button" disabled={mutation.isPending} onClick={cancelEdit}><CustomerIcon name="close" />取消</button>
        <button className="button primary" type="submit" disabled={mutation.isPending}><CustomerIcon name="check" />{mutation.isPending ? '正在保存…' : '保存客户'}</button>
      </div>
    </header>
    {changed && <div className="alert warning" role="status">客户资料已更新，当前输入仍保留。
      <ConfirmButton label="放弃本次编辑并读取最新的客户资料？" onConfirm={() => {
        setOriginal(record.input)
        setInput(record.input)
        setBase({ revision: record.record_revision, epoch: record.data_epoch })
        setDuplicate([])
        mutation.reset()
      }}>重新载入客户资料</ConfirmButton>
    </div>}
    {mutation.isError && <Problem error={mutation.error} />}
    <Duplicates matches={duplicate}>{submitNew ? <p>请返回邮件核对并关联已有客户。</p> : <button className="button" type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(true)}>确认继续保存</button>}</Duplicates>
    </div>
    <div className="editor-workspace">
    <nav className="editor-nav" aria-label="客户表单分区">{(Object.entries(editorGroups) as Array<[EditorGroup, string]>)
      .filter(([key]) => key !== 'custom' || !record).map(([key,label]) =>
        <button type="button" key={key} aria-controls={sectionPrefix + key}
          aria-current={group === key ? 'location' : undefined} onClick={() => goTo(key)}>
          <CustomerIcon name={key === 'basic' ? 'contact' : key === 'channels' ? 'mail' : key === 'interests' ? 'box' : key === 'notes' ? 'note' : 'settings'} />{label}
          {modified[key] && <small className="editor-modified" title="本区有修改">已改</small>}
          {key === 'channels' && input.methods.length > 0 && <small>{input.methods.length}</small>}
          {key === 'interests' && input.interests.length > 0 && <small>{input.interests.length}</small>}
        </button>)}
      <div className="editor-expand">
        <button type="button" onClick={() => expandSections(true)}>展开全部</button>
        <button type="button" onClick={() => expandSections(false)}>收起选填分区</button>
      </div>
    </nav>
    <fieldset className="editor-fields" disabled={mutation.isPending}
      onFocusCapture={event => {
        const section = (event.target as HTMLElement).closest<HTMLElement>('[data-editor-group]')
        if (section) setGroup(section.dataset.editorGroup as EditorGroup)
      }}>
      <section className="panel" id={sectionPrefix+'basic'} data-editor-group="basic" data-active={group === 'basic'} tabIndex={-1}>
        <h2><CustomerIcon name="contact" />基本信息</h2>
        <div className="form-grid">
          <Field className="edit-display_name" label="联系人 / 客户称呼 *"><input data-required-field="" required autoFocus={initialGroup === 'basic'} placeholder="联系人姓名，也可先填写公司称呼" value={input.display_name} onChange={e => update('display_name', e.target.value)} /></Field>
          {fieldsFor(['company_name','country_region'])}
          <Field className="edit-stage" label="客户阶段"><Select statusField="stage" value={input.stage} onChange={e => update('stage', e.target.value as Stage)}>
            {Object.entries(stages).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select></Field>
          {fieldsFor(['customer_level','customer_source'])}
        </div>
        {!record && <label className="edit-relationship"><input type="checkbox" checked={confirmedRelationship} onChange={event => setConfirmedRelationship(event.target.checked)} /> 已通过其他渠道与这位客户进行过业务沟通</label>}
      </section>
      <section className="panel" id={sectionPrefix+'channels'} data-editor-group="channels" data-active={group === 'channels'} tabIndex={-1}>
        <div className="section-heading"><h2><CustomerIcon name="mail" />联系方式</h2></div>
        <div className="form-grid">{fieldsFor(['website_url','primary_language'])}</div>
        <div className="row-actions editor-channel-tools">
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('email')}><CustomerIcon name="mail" />添加邮箱</button>
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('phone')}><CustomerIcon name="plus" />添加电话</button>
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('whatsapp')}><CustomerIcon name="plus" />添加 WhatsApp</button>
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('linkedin')}><CustomerIcon name="plus" />添加领英</button>
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('other')}><CustomerIcon name="plus" />其他渠道</button>
        </div>
        {input.methods.map((method, index) => (
          <div className="form-grid collection-row" key={method.id ?? 'new-method-' + index}>
            <Field label="渠道类型"><Select value={method.kind} onChange={e => updateMethod(index, { kind: e.target.value as MethodKind })}>
              {Object.entries(methodKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select></Field>
            <Field label="账号"><input data-required-field="" required type={method.kind === 'email' ? 'email' : 'text'}
              value={method.value} onChange={e => updateMethod(index, { value: e.target.value, is_verified: false })} /></Field>
            <Field label="渠道备注"><input value={method.label} onChange={e => updateMethod(index, { label: e.target.value })} /></Field>
            <div className="row-actions"><label><input type="checkbox" checked={method.is_primary} onChange={e => updateMethod(index, { is_primary: e.target.checked })} />主要</label>
              <label><input type="checkbox" checked={method.is_verified} onChange={e => updateMethod(index, { is_verified: e.target.checked })} />已核实</label>
              <button type="button" className="text-button" onClick={() => update('methods', input.methods.filter((_, i) => i !== index))}>移除</button></div>
          </div>
        ))}
      </section>
      <details className="panel editor-section" id={sectionPrefix+'business'} data-editor-group="business" data-active={group === 'business'} tabIndex={-1}>
        <summary><CustomerIcon name="settings" />业务状态<span>客户类型 · 样品 · 批量订单</span></summary>
        <div className="form-grid">
          {fieldsFor(['customer_type','first_contact_channel','sample_status','bulk_order_status','alibaba_buyer_id'])}
          <Field className="edit-first_contact_at" label="人工记录的首次联系时间"><input type="datetime-local" value={dateInput(input.first_contact_at)}
            onChange={e => update('first_contact_at', fromDateInput(e.target.value))} /></Field>
          <Field className="edit-last_contact_at" label="人工记录的最近联系时间"><input type="datetime-local" value={dateInput(input.last_contact_at)}
            onChange={e => update('last_contact_at', fromDateInput(e.target.value))} /></Field>
        </div>
      </details>
      <details className="panel editor-section" id={sectionPrefix+'interests'} data-editor-group="interests" data-active={group === 'interests'} tabIndex={-1}><summary><CustomerIcon name="box" />产品兴趣{input.interests.length > 0 && ' · ' + input.interests.length}</summary>
        <div className="section-heading"><button className="button" type="button" disabled={input.interests.length >= 20}
          onClick={() => {
            update('interests', [...input.interests, { product_text: '', intent_quantity: null, quantity_is_estimate: false, requirement: '' }])
            requestAnimationFrame(() => focusField('interests', input.interests.length))
          }}>添加产品</button></div>
        {input.interests.map((interest, index) => (
          <div className="form-grid collection-row" key={interest.id ?? 'new-interest-' + index}>
            <Field label="型号或品类"><input data-required-field="" required value={interest.product_text} onChange={e => updateInterest(index, { product_text: e.target.value })} /></Field>
            <Field label="意向数量"><input type="number" min="0" max="9000000000000000" step="1" value={interest.intent_quantity ?? ''}
              onChange={e => updateInterest(index, { intent_quantity: e.target.value ? e.target.valueAsNumber : null })} /></Field>
            <Field label="采购要求"><input value={interest.requirement} onChange={e => updateInterest(index, { requirement: e.target.value })} /></Field>
            <div className="row-actions"><label><input type="checkbox" checked={interest.quantity_is_estimate}
              onChange={e => updateInterest(index, { quantity_is_estimate: e.target.checked })} />估算</label>
              <button className="text-button" type="button" onClick={() => update('interests', input.interests.filter((_, i) => i !== index))}>移除</button></div>
          </div>
        ))}
      </details>
      {!record && <details className="panel editor-section" id={sectionPrefix+'custom'} data-editor-group="custom"
        data-active={group === 'custom'} tabIndex={-1}>
        <summary><CustomerIcon name="settings" />自定义属性</summary>
        <NewCustomerFields values={custom} manage={() => setManagingFields(true)}
          change={(id, value) => setCustom(old => ({ ...old, [id]: value }))} />
      </details>}
      <details className="panel editor-section" id={sectionPrefix+'notes'} data-editor-group="notes" data-active={group === 'notes'} tabIndex={-1}>
        <summary><CustomerIcon name="note" />备注与需求</summary><div className="form-grid">
          <Field className="edit-main_need" label="主要需求"><textarea rows={3} value={input.main_need} onChange={e => update('main_need', e.target.value)} /></Field>
          <Field className="edit-notes" label="备注"><textarea rows={3} value={input.notes} onChange={e => update('notes', e.target.value)} /></Field>
        </div>
      </details>
    </fieldset>
    <aside className="editor-guide" aria-label="填写提示">
      <h2>填写进度</h2>
      <ul className="editor-progress">
        <li data-complete={Boolean(input.display_name.trim())}><CustomerIcon name={input.display_name.trim() ? 'checkCircle' : 'contact'} />{input.display_name.trim() ? '已有客户名称' : '待填写客户名称'}</li>
        <li data-complete={input.methods.some(method => method.value.trim())}><CustomerIcon name="mail" />{input.methods.filter(method => method.value.trim()).length} 个联系渠道</li>
        <li data-complete={input.interests.some(interest => interest.product_text.trim())}><CustomerIcon name="box" />{input.interests.filter(interest => interest.product_text.trim()).length} 项产品兴趣</li>
      </ul>
      {!!gaps.length && <>
        <h2>待填写 · {gaps.length}</h2>
        <div className="editor-gaps">{gaps.map(gap =>
          <button type="button" key={gap.group + ('index' in gap ? gap.index : '')} disabled={mutation.isPending} onClick={() => focusGap(gap)}>
            <span>{gap.label}</span>{'index' in gap && <small>第 {gap.index + 1} 项</small>}
          </button>)}</div>
      </>}
      <h2>保存时检查</h2>
      <ul><li>姓名、邮箱与网址格式</li><li>现有客户与候选客户中的可能重复项</li></ul>
    </aside>
    </div>
    <dialog ref={discard} className="confirmation" aria-label="放弃客户编辑">
      <h2>放弃本次修改并返回？</h2>
      <p>{(Object.keys(modified) as EditorGroup[]).filter(key => modified[key]).map(key => editorGroups[key]).join('、')} 尚未保存。</p><div className="form-footer">
        <button className="button" type="button" onClick={() => discard.current?.close()}>继续编辑</button>
        <button className="button" type="button" onClick={cancel}>放弃修改</button>
      </div>
    </dialog>
  </form>
  {review && <Suspense fallback={<p role="status">正在加载字段核对…</p>}><ContactReview original={original} input={input} groups={editorGroups} catalog={catalog} managed={managed}
    changesOnly={review === 'changes'} custom={record ? undefined : custom} confirmed={confirmedRelationship} stale={Boolean(changed)}
    close={() => setReview(undefined)} locate={({ group: key, index, selector }) => {
      setReview(undefined)
      requestAnimationFrame(() => {
        const section = document.getElementById(sectionPrefix + key)
        if (!section) return
        if (section instanceof HTMLDetailsElement) section.open = true
        const row = index !== undefined ? section.querySelectorAll(key === 'custom' ? '.form-grid > *' : '.collection-row')[index]
          : selector ? section.querySelector(selector) : null
        const target = row?.querySelector<HTMLElement>('[data-required-field]') ??
          row?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, [role="combobox"]') ?? section
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'center', inline: 'nearest' })
      })
    }} /></Suspense>}
  {managingFields && <NewCustomerFieldManager close={() => { setManagingFields(false); goTo('custom') }} />}
  </>
}

function NewCustomerFieldManager({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="customer-editor-dialog" aria-label="客户字段" onClose={close}>
    <FieldManager back={() => dialog.current?.close()} backLabel="返回新增客户" />
  </dialog>
}

export function CustomerEditorDialog({ record, group, close }: { record: Contact; group: EditorGroup; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="customer-editor-dialog" ref={dialog} aria-label="编辑客户" onCancel={event => event.preventDefault()}>
    <ContactEditor record={record} initialGroup={group} cancel={close} saved={close} />
  </dialog>
}


function StateSelect({ field, catalog, value, change }: {
  field: string; catalog: StateOption[]; value: string; change: (value: string) => void
}) {
  const option = findState(catalog, field, value)
  const allowCustom = field === 'customer_type' || field === 'customer_source'
  const [custom, setCustom] = useState(false)
  const editingCustom = allowCustom && (custom || Boolean(value && !option))
  return <><Select statusField={field === 'sample_status' ? 'sample' : field === 'customer_level' ? 'level' : undefined} value={editingCustom ? '__custom__' : option?.code ?? value} onChange={e => {
    if (e.target.value === '__custom__') { setCustom(true); if (option) change('') }
    else { setCustom(false); change(e.target.value) }
  }}>
    <option value="">未设置</option>
    {value && !option && !allowCustom && <option value={value}>历史值 · {value}</option>}
    {catalog.filter(item => item.field === field && (!item.archived || item.code === option?.code)).map(item =>
      <option key={item.code} value={item.code} disabled={item.archived}>{item.label}{item.archived ? '（已停用）' : ''}</option>)}
    {allowCustom && <option value="__custom__">自定义填写</option>}
  </Select>{editingCustom && <input aria-label={`自定义${field === 'customer_type' ? '客户类型' : '客户来源'}`} value={value} onChange={event => change(event.target.value)} />}</>
}
