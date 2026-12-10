// The palette is tested with synthetic colors and does not touch user data.
import assert from 'node:assert/strict'
import { colorPair, colorPresets, contrastRatio, isHexColor, levelColorPair } from '../apps/desktop/src/ui/colors.ts'

for (const preset of colorPresets) {
  for (const color of [preset.soft, preset.vivid]) {
    const pair = levelColorPair(color)
    assert.ok(isHexColor(pair.background) && isHexColor(pair.text), `${preset.label}: expected hex colors`)
    assert.ok(contrastRatio(pair.background, pair.text) >= 4.5, `${preset.label}: insufficient grade contrast`)
    assert.ok(contrastRatio(pair.background, '#000000') > 15, `${preset.label}: grade background should be light`)
  }
}
for (const color of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#123456']) {
  const pair = levelColorPair(color)
  assert.ok(contrastRatio(pair.background, pair.text) >= 4.5, `${color}: insufficient contrast`)
}
assert.notEqual(levelColorPair('#dbeafe').text, levelColorPair('#fef3c7').text, 'different hues must produce different grade text colors')
assert.deepEqual(levelColorPair('amber'), colorPair('amber', 'status'), 'legacy named colors are preserved')
assert.deepEqual(colorPair('#dbeafe', 'field'), { background: '#dbeafe', text: '#142238' }, 'custom-field colors are unchanged')
console.log(`Grade colors passed contrast checks for ${colorPresets.length * 2} presets and edge cases`)
