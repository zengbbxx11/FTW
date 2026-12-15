import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

type Request = (leave: () => void, only?: string) => void
type Guard = {
  request: Request
  hasPending: () => boolean
  register: (label: string, busy: boolean) => () => void
}
const LeaveContext = createContext<Guard | null>(null)

export function useLeave() {
  const guard = useContext(LeaveContext)
  if (!guard) throw Error('Missing LeaveGuard')
  return guard.request
}

export function useHasPendingEdit() {
  const guard = useContext(LeaveContext)
  if (!guard) throw Error('Missing LeaveGuard')
  return guard.hasPending
}

export function usePendingEdit(label: string, dirty: boolean, busy = false) {
  const guard = useContext(LeaveContext)
  useLayoutEffect(() => {
    if (dirty || busy) return guard?.register(label, busy)
  }, [guard, label, dirty, busy])
  return useLeave()
}

export function LeaveGuard({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [prompt, setPrompt] = useState<{ labels: string; leave?: () => void }>()
  const [guard] = useState<Guard>(() => {
    const edits = new Set<{ label: string; busy: boolean }>()
    return {
      hasPending: () => edits.size > 0,
      register(label, busy) {
        const edit = { label, busy }
        edits.add(edit)
        return () => { edits.delete(edit) }
      },
      request(leave, only) {
        const pending = [...edits].filter(edit => !only || edit.label === only)
        if (!pending.length) return leave()
        setPrompt({ labels: pending.map(item => item.label).join('、'), leave: pending.some(item => item.busy) ? undefined : leave })
      },
    }
  })
  useLayoutEffect(() => {
    if (prompt) dialog.current?.showModal()
  }, [prompt])
  function dismiss() {
    dialog.current?.close()
    setPrompt(undefined)
  }
  return <LeaveContext.Provider value={guard}>
    {children}
    <dialog ref={dialog} className="confirmation leave-confirm" aria-labelledby="leave-title" aria-describedby="leave-detail"
      onCancel={event => { event.preventDefault(); dismiss() }}>
      <h2 id="leave-title">{prompt?.leave ? '放弃未保存的修改？' : '当前操作尚未完成'}</h2>
      <p id="leave-detail">{prompt?.labels}{prompt?.leave ? '有修改尚未保存。离开后将丢失本次输入。' : '正在处理，请完成后再切换页面。'}</p>
      <div className="form-footer">
        <button type="button" className="button primary" onClick={dismiss}>{prompt?.leave ? '继续编辑' : '返回'}</button>
        {prompt?.leave && <button type="button" className="button" onClick={() => { dismiss(); prompt.leave?.() }}>放弃并离开</button>}
      </div>
    </dialog>
  </LeaveContext.Provider>
}
