import { useState } from 'react'
import { chooseMailAssets, mailCall, mailError, type Asset, type CustomerMailFile, type Draft } from './api'

export const fileLimit = 4
export const byteLimit = 10 * 1024 * 1024
export type FileInfo = Pick<Asset, 'filename' | 'sha256' | 'size'>
type Picked = Asset & { origin: '原草稿' | '本地文件' | '客户资料' }

export function fileNumber(index: number) {
  return String(index + 1).padStart(2, '0')
}

export function fileWeight(files: FileInfo[]) {
  return files.reduce((sum, file) => sum + file.size, 0)
}

export function sameFile(left: FileInfo, right: FileInfo) {
  return left.filename === right.filename && left.sha256 === right.sha256 && left.size === right.size
}

// Compare the full digest. The shortened fingerprint is for display only.
export function fileNote(files: FileInfo[], index: number) {
  const file = files[index]
  const peers = files.filter((_, i) => i !== index)
  const sameName = peers.filter(other => other.filename === file.filename)
  if (sameName.some(other => other.sha256 && file.sha256 && other.sha256 !== file.sha256)) return '同名 · 校验值不同'
  if (sameName.length) return '同名文件'
  if (file.sha256 && peers.some(other => other.sha256 === file.sha256)) return '同内容 · 名称不同'
  return ''
}

export function useDraftAttachments(contact: string, existing?: Draft) {
  const [original] = useState(existing)
  const [picked, setPicked] = useState<Picked[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const initial = original?.attachments ?? []
  const attachments = picked ?? initial

  async function current(): Promise<Picked[]> {
    if (picked) return picked
    if (!original || !initial.length) return []
    const { rows } = await mailCall({ action: 'prepare_draft_assets', id: original.id, revision: original.revision }, 'assets')
    if (rows.length !== initial.length || rows.some((file, i) => !sameFile(file, initial[i]))) {
      throw new Error('approval_snapshot_changed')
    }
    return rows.map(file => ({ ...file, origin: '原草稿' }))
  }

  function commit(next: Picked[], feedback: string) {
    if (next.length > fileLimit || fileWeight(next) > byteLimit) throw new Error('attachment_limit')
    const unchanged = initial.length === next.length && next.every((file, i) => sameFile(file, initial[i]))
    setPicked(unchanged ? null : next)
    setNotice(feedback)
    setError('')
  }

  async function edit(action: () => Promise<void>) {
    setBusy(true)
    setNotice('')
    try { await action() }
    catch (reason) { setError(mailError(reason)) }
    finally { setBusy(false) }
  }

  function local() {
    return edit(async () => {
      const selected = await chooseMailAssets()
      if (!selected.length) return
      const unique = selected.filter((file, i) =>
        !attachments.some(row => sameFile(row, file)) && selected.findIndex(row => row.id === file.id) === i)
      if (!unique.length) {
        setNotice('所选文件已在草稿中，没有重复添加。')
        return
      }
      if (attachments.length + unique.length > fileLimit || fileWeight(attachments) + fileWeight(unique) > byteLimit) {
        throw new Error('attachment_limit')
      }
      const next = await current()
      const added: Picked[] = unique.map(row => ({ ...row, origin: '本地文件' }))
      const skipped = selected.length - unique.length
      commit([...next, ...added], '已添加 ' + added.length + ' 件本地附件' + (skipped ? '，跳过重复项 ' + skipped + ' 件' : ''))
    })
  }

  function customer(file: CustomerMailFile, at?: number) {
    return edit(async () => {
      if (!file.document_id || file.origin !== 'document' || file.contact_id !== contact) throw new Error('attachment_not_available')
      const next = [...await current()]
      const { rows } = await mailCall({ action: 'customer_document_asset', contact_id: contact, document_id: file.document_id }, 'assets')
      const asset = rows[0]
      if (!asset || asset.filename !== file.filename || (file.sha256 && asset.sha256 !== file.sha256) ||
        (file.size != null && asset.size !== file.size)) throw new Error('attachment_storage_unavailable')
      if (next.some(row => row.id === asset.id)) {
        setNotice('客户文件已在草稿中，没有重复添加。')
        return
      }
      const position = at ?? next.length
      next[position] = { ...asset, origin: '客户资料' }
      commit(next, (at === undefined ? '已添加附件 ' : '已替换附件 ') + fileNumber(position) + ' · ' + file.filename)
    })
  }

  function remove(index: number) {
    return edit(async () => commit((await current()).filter((_, i) => i !== index), '已移除附件 ' + fileNumber(index)))
  }

  return {
    attachments, picked, busy, error, notice, customer, local, remove,
    origin: (index: number) => picked?.[index]?.origin ?? '原草稿',
    clear: () => commit([], '已移除全部附件'),
    reset: () => { setPicked(null); setNotice('已恢复编辑前的附件清单。'); setError('') },
    keep: () => { setError(''); setNotice('已保留当前附件清单。') },
  }
}
