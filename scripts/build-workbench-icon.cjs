// Regenerate the Windows icon from the same vector used by the desktop shell.
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.FTW_PLAYWRIGHT_MODULE || 'playwright')

async function build() {
  const root = path.resolve(__dirname, '../apps/desktop')
  const svg = fs.readFileSync(path.join(root, 'public/ftw.svg'))
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
  const browser = await chromium.launch({ headless: true, executablePath: process.env.FTW_BROWSER_EXECUTABLE || undefined })
  try {
    const page = await browser.newPage()
    const frames = await page.evaluate(async ({ src, sizes }) => {
      const image = new Image()
      image.src = src
      await image.decode()
      return sizes.map(size => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        canvas.getContext('2d').drawImage(image, 0, 0, size, size)
        return canvas.toDataURL().split(',')[1]
      })
    }, { src: 'data:image/svg+xml;base64,' + svg.toString('base64'), sizes })
    const images = frames.map(frame => Buffer.from(frame, 'base64'))
    const header = Buffer.alloc(6 + 16 * sizes.length)
    header.writeUInt16LE(1, 2)
    header.writeUInt16LE(sizes.length, 4)
    let offset = header.length
    images.forEach((image, index) => {
      const pos = 6 + 16 * index
      header[pos] = header[pos + 1] = sizes[index] % 256
      header.writeUInt16LE(1, pos + 4)
      header.writeUInt16LE(32, pos + 6)
      header.writeUInt32LE(image.length, pos + 8)
      header.writeUInt32LE(offset, pos + 12)
      offset += image.length
    })
    fs.writeFileSync(path.join(root, 'src-tauri/icons/icon.ico'), Buffer.concat([header, ...images]))
  } finally { await browser.close() }
}
build().catch(error => { console.error(error); process.exitCode = 1 })
