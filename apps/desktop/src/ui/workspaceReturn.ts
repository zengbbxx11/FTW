// Keep only the source of the current drill-down, never business data or a persistent history.
export type WorkspaceReturn<T> = {
  page: T
  label: string
  trigger: HTMLElement | null
  scroll: { element: HTMLElement; top: number; left: number }[]
}

export function rememberWorkspace<T>(page: T, label: string): WorkspaceReturn<T> {
  const workspace = document.getElementById('workbench')
  const trigger = document.activeElement instanceof HTMLElement && workspace?.contains(document.activeElement)
    ? document.activeElement : null
  const elements = workspace ? [workspace, ...workspace.querySelectorAll<HTMLElement>('.mail-reader, .mail-list-scroll, .order-link-column ul, .order-mail-list, .mail-origin-list, .followup-list, .followup-detail, .activity-files ul')] : []
  return { page, label, trigger, scroll: elements.map(element => ({ element, top: element.scrollTop, left: element.scrollLeft })) }
}

export function restoreWorkspace({ trigger, scroll }: WorkspaceReturn<unknown>) {
  requestAnimationFrame(() => {
    for (const { element, top, left } of scroll) {
      if (!element.isConnected || !element.getClientRects().length) continue
      element.scrollTop = top
      element.scrollLeft = left
    }
    if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true })
    else document.getElementById('workbench')?.focus({ preventScroll: true })
  })
}
