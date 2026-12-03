import { useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Check, ChevronDown, RotateCcw } from 'lucide-react'
import { colorPair, colorPresets, colorStyle, isHexColor, type ColorContext } from './colors'
import './color-picker.css'

export function ColorPicker({ label, value, change, context = 'field', preview, reset }: {
  label: string; value: string; change: (value: string) => void; context?: ColorContext
  preview?: string; reset?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [hex, setHex] = useState(() => colorPair(value, context).background)
  const [focusIndex, setFocusIndex] = useState(0)
  const [container, setContainer] = useState<HTMLElement | undefined>()
  const trigger = useRef<HTMLButtonElement>(null)
  const pair = colorPair(value, context)
  function toggle(next: boolean) {
    if (next) {
      setContainer(trigger.current?.closest<HTMLElement>('dialog[open], [popover]') ?? undefined)
      setHex(pair.background)
      const colors = colorPresets.flatMap(item => [item.soft, item.vivid])
      const selected = colors.findIndex(color => color.toLowerCase() === pair.background.toLowerCase())
      setFocusIndex(selected < 0 ? 0 : selected)
    }
    setOpen(next)
  }
  function choose(next: string) {
    setHex(next.toLowerCase())
    change(next.toLowerCase())
  }
  return <Popover.Root open={open} onOpenChange={toggle}>
    <Popover.Trigger asChild><button ref={trigger} type="button" className="color-picker-trigger" aria-label={label}>
      <span className="custom-field-value color-picker-preview" style={colorStyle(value, context)}>{preview || '颜色预览'}</span>
      <ChevronDown aria-hidden="true" />
    </button></Popover.Trigger>
    <Popover.Portal container={container}><Popover.Content className="ftw-popup color-picker" aria-label={label} align="end" sideOffset={6} collisionPadding={10}>
      <div className="color-picker-heading"><strong>{label}</strong><span className="custom-field-value" style={colorStyle(value, context)}>{preview || '颜色预览'}</span></div>
      {(['soft', 'vivid'] as const).map(tone => <div className="color-palette-group" key={tone}>
        <small>{tone === 'soft' ? '柔和' : '鲜明'}</small>
        <div className="color-palette-grid" role="group" aria-label={tone === 'soft' ? '柔和颜色' : '鲜明颜色'}>
          {colorPresets.map((preset, index) => {
            const color = preset[tone], selected = color.toLowerCase() === pair.background.toLowerCase()
            const swatchIndex = index * 2 + (tone === 'vivid' ? 1 : 0)
            return <button type="button" key={preset.label} title={`${preset.label} · ${tone === 'soft' ? '柔和' : '鲜明'}`}
              aria-label={`${preset.label} · ${tone === 'soft' ? '柔和' : '鲜明'}`} aria-pressed={selected}
              tabIndex={focusIndex === swatchIndex ? 0 : -1} onFocus={() => setFocusIndex(swatchIndex)}
              onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
                event.preventDefault()
                const buttons = Array.from(event.currentTarget.closest('.color-picker')!.querySelectorAll<HTMLButtonElement>('.color-swatch'))
                const current = buttons.indexOf(event.currentTarget)
                const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -12 : 12
                buttons[(current + step + buttons.length) % buttons.length]?.focus()
              }}
              className="color-swatch" style={colorStyle(color, context)} onClick={() => choose(color)}>
              {selected && <Check aria-hidden="true" />}
            </button>
          })}
        </div>
      </div>)}
      <div className="color-custom-row"><label className="color-native-label">自定义
        <input type="color" value={pair.background} aria-label={`${label}取色器`} onChange={event => choose(event.target.value)} />
      </label>
        <input aria-label={`${label}颜色代码`} spellCheck={false} value={hex} maxLength={7} placeholder="#008C88"
          onChange={event => { const next = event.target.value; setHex(next); if (isHexColor(next)) change(next.toLowerCase()) }}
          onBlur={() => { if (!isHexColor(hex)) setHex(pair.background) }} />
        {reset && <button type="button" className="button" onClick={() => { reset(); setOpen(false) }}><RotateCcw aria-hidden="true" />恢复默认</button>}
      </div>
      <p className="muted">文字颜色自动调整，确保清晰可读。</p>
    </Popover.Content></Popover.Portal>
  </Popover.Root>
}
