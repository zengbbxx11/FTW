import { useMutation } from '@tanstack/react-query'
import { Image } from 'lucide-react'
import { useState } from 'react'
import { mailCall, mailError } from '../mail/api'

export function canPreview(mime: string | null): mime is string {
  return !!mime && ['image/png', 'image/jpeg', 'image/webp'].includes(mime)
}

export function PhotoPreview({ id, mime, name }: { id: string; mime: string; name: string }) {
  const [source, setSource] = useState('')
  const preview = useMutation({ mutationFn: async () => {
    const parts: string[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const chunk: { next_offset: number | null; content_base64: string } =
        await mailCall({ action: 'preview_customer_image', id, offset }, 'document_chunk')
      if (chunk.next_offset !== null && chunk.next_offset <= offset) throw new Error('图片读取位置无效。')
      parts.push(chunk.content_base64)
      offset = chunk.next_offset
    }
    return `data:${mime};base64,${parts.join('')}`
  }, onSuccess: setSource })
  return <div className="customer-file-preview">
    {source ? <img src={source} alt={name} /> :
      <button type="button" className="button" disabled={preview.isPending} onClick={() => preview.mutate()}>
        <Image aria-hidden="true" />{preview.isPending ? '正在读取图片…' : '预览图片'}</button>}
    {preview.isError && <p className="alert error" role="alert">{mailError(preview.error)}</p>}
  </div>
}
