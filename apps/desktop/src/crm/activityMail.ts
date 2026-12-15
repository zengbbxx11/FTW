import { createContext } from 'react'
import type { Activity } from './api'

export type ActivityMail = {
  activity: string; revision: number; contact: string; name: string; time: number
  direction: 'inbox' | 'outbound'; id: string
}

export function activityMail(row: Activity): ActivityMail | undefined {
  if (!row.mail_target_id || row.source !== 'system' ||
    (row.event_type !== 'email_received' && row.event_type !== 'email_sent')) return
  return {
    activity: row.id, revision: row.revision, contact: row.contact_id, name: row.contact_name, time: row.occurred_at,
    direction: row.event_type === 'email_received' ? 'inbox' : 'outbound', id: row.mail_target_id,
  }
}

export const OpenActivityOrder = createContext<((source: ActivityMail, order: string, batch?: string) => void) | undefined>(undefined)

export const OpenActivityMail = createContext<((source: ActivityMail) => void) | undefined>(undefined)
