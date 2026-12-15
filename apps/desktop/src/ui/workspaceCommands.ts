import { useLayoutEffect, useSyncExternalStore } from 'react'

export type LocalCommand = { label: string; run: () => void }
type Group = { title: string; actions: LocalCommand[] }

// Only the open panel subscribes. A hidden React Activity releases its local actions.
let current: Group | undefined
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function publish(group?: Group) {
  current = group
  for (const listener of listeners) listener()
}

export function useWorkspaceCommands(group?: Group) {
  useLayoutEffect(() => {
    if (!group) return
    publish(group)
    return () => { if (current === group) publish() }
  }, [group])
}

export function useCurrentCommands() {
  return useSyncExternalStore(subscribe, () => current)
}
