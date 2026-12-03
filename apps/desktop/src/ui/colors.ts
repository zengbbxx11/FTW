import { amber, blue, bronze, brown, crimson, cyan, gold, gray, green, indigo, iris, jade,
  orange, pink, plum, purple, red, ruby, sky, slate, teal, tomato, violet, yellow } from '@radix-ui/colors'
import type { CSSProperties } from 'react'

type ColorPair = { background: string; text: string }
export type ColorContext = 'status' | 'field'

// Keep the existing named colors exactly as they appeared before custom colors were added.
const legacy: Record<ColorContext, Record<string, ColorPair>> = {
  status: {
    gray: { background: '#e8edf4', text: '#374b65' }, blue: { background: '#dfedfc', text: '#174b88' },
    teal: { background: '#d7f0ee', text: '#11615c' }, green: { background: '#e2f5e6', text: '#1e5d33' },
    amber: { background: '#fff0c8', text: '#725212' }, orange: { background: '#ffead6', text: '#844419' },
    purple: { background: '#ede6fb', text: '#513688' }, rose: { background: '#fae4e7', text: '#82243b' },
  },
  field: {
    gray: { background: '#e2e8f0', text: '#334155' }, teal: { background: '#ccfbf1', text: '#115e59' },
    blue: { background: '#dbeafe', text: '#1e40af' }, green: { background: '#dcfce7', text: '#166534' },
    amber: { background: '#fef3c7', text: '#92400e' }, purple: { background: '#f3e8ff', text: '#6b21a8' },
    rose: { background: '#ffe4e6', text: '#9f1239' },
  },
}

const families = [
  ['灰', gray.gray3, gray.gray9], ['石板', slate.slate3, slate.slate9],
  ['棕', brown.brown3, brown.brown9], ['古铜', bronze.bronze3, bronze.bronze9],
  ['金', gold.gold3, gold.gold9], ['黄', yellow.yellow3, yellow.yellow9],
  ['琥珀', amber.amber3, amber.amber9], ['橙', orange.orange3, orange.orange9],
  ['番茄', tomato.tomato3, tomato.tomato9], ['红', red.red3, red.red9],
  ['宝石红', ruby.ruby3, ruby.ruby9], ['绯红', crimson.crimson3, crimson.crimson9],
  ['粉', pink.pink3, pink.pink9], ['梅', plum.plum3, plum.plum9],
  ['紫', purple.purple3, purple.purple9], ['紫罗兰', violet.violet3, violet.violet9],
  ['鸢尾', iris.iris3, iris.iris9], ['靛', indigo.indigo3, indigo.indigo9],
  ['蓝', blue.blue3, blue.blue9], ['天蓝', sky.sky3, sky.sky9],
  ['青蓝', cyan.cyan3, cyan.cyan9], ['青绿', teal.teal3, teal.teal9],
  ['翡翠', jade.jade3, jade.jade9], ['绿', green.green3, green.green9],
] as const

export const colorPresets = families.map(([label, soft, vivid]) => ({ label, soft, vivid }))
export const isHexColor = (value: string) => /^#[\da-f]{6}$/i.test(value)

function luminance(hex: string) {
  const components = [1, 3, 5].map(start => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return components[0] * 0.2126 + components[1] * 0.7152 + components[2] * 0.0722
}

export function contrastRatio(first: string, second: string) {
  const a = luminance(first), b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function colorPair(value: string, context: ColorContext): ColorPair {
  if (!isHexColor(value)) return legacy[context][value] ?? legacy[context].gray
  const text = contrastRatio(value, '#142238') >= 4.5 ? '#142238'
    : contrastRatio(value, '#ffffff') >= 4.5 ? '#ffffff' : '#000000'
  return { background: value.toLowerCase(), text }
}

export function colorStyle(value: string, context: ColorContext = 'field'): CSSProperties {
  const pair = colorPair(value, context)
  return { backgroundColor: pair.background, color: pair.text }
}
