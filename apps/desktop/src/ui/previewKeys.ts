import type { KeyboardEvent } from 'react'

// Only move the preview when a record's own selection button has focus.
export function previewKeys(event: KeyboardEvent<HTMLElement>) {
  const button = event.target
  if (!(button instanceof HTMLButtonElement) || !button.hasAttribute('data-preview') ||
      event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing) return
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-preview]:not(:disabled)'))
  const index = buttons.indexOf(button)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1)
  event.preventDefault()
  const target = buttons[next]
  if (!target || target === button) return
  target.focus({ preventScroll: true })
  target.click()
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}
