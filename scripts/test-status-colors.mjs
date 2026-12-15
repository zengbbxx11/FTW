// The palette is tested with synthetic colors and does not touch user data.
import assert from 'node:assert/strict'
import { colorPair, colorPresets, contrastRatio, isHexColor, levelColorPair } from '../apps/desktop/src/ui/colors.ts'

// 1.2.47 distinguishes vivid and soft choices by HSL lightness. The text is tinted,
// so contrast against pure black is not a measure of the rendered pair.
function lightness(hex) {
  const rgb = hex.slice(1).match(/../g).map(byte => Number.parseInt(byte, 16))
  return (Math.min(...rgb) + Math.max(...rgb)) / 510
}
let minimumContrast = Infinity
for (const preset of colorPresets) {
  const soft = levelColorPair(preset.soft)
  const vivid = levelColorPair(preset.vivid)
  assert.ok(lightness(soft.background) > lightness(vivid.background), preset.label + ': soft should be lighter than vivid')
  for (const color of [preset.soft, preset.vivid]) {
    const pair = levelColorPair(color)
    assert.ok(isHexColor(pair.background) && isHexColor(pair.text), `${preset.label}: expected hex colors`)
    assert.ok(contrastRatio(pair.background, pair.text) >= 4.5, `${preset.label}: insufficient grade contrast`)
    minimumContrast = Math.min(minimumContrast, contrastRatio(pair.background, pair.text))
    const light = lightness(pair.background)
    const rounding = 0.5 / 255
    assert.ok(light >= 0.82 - rounding && light <= 0.91 + rounding, preset.label + ': light surface outside range')
  }
}
for (const color of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#123456']) {
  const pair = levelColorPair(color)
  assert.ok(contrastRatio(pair.background, pair.text) >= 4.5, `${color}: insufficient contrast`)
}
assert.notEqual(levelColorPair('#dbeafe').text, levelColorPair('#fef3c7').text, 'different hues must produce different grade text colors')
assert.deepEqual(levelColorPair('amber'), colorPair('amber', 'status'), 'legacy named colors are preserved')
assert.deepEqual(colorPair('#dbeafe', 'field'), { background: '#dbeafe', text: '#142238' }, 'custom-field colors are unchanged')
console.log('Minimum text contrast:', minimumContrast.toFixed(3))
console.log(`Grade colors passed contrast checks for ${colorPresets.length * 2} presets and edge cases`)
