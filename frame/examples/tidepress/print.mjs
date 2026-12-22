import { palettes } from './collection.mjs'

export function draw(canvas, item, width) {
  paint(canvas, item, width, palettes[item.palette]).next()
}

// Keep paint self-contained. The offline file and the server build send the
// same function to an export worker. Coordinates stay in print space.
function* paint(canvas, { seed, density, swell }, width, inks, sliced = false) {
  function noise(seed) {
    return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  }
  const [paper, sun] = inks
  const rnd = noise((seed + 7) * 48271)
  const { sin, cos, PI, exp } = Math
  const W = 1000,
    H = 540
  canvas.width = width
  canvas.height = Math.round((width * H) / W)
  const g = canvas.getContext('2d', { alpha: false })
  g.scale(width / W, width / W)
  function fill(color, alpha = 1) {
    g.fillStyle = color
    g.globalAlpha = alpha
  }
  function disk(x, y, r) {
    g.beginPath()
    g.arc(x, y, r, 0, 2 * PI)
    g.fill()
  }
  function brush(color, size, alpha = 1) {
    g.strokeStyle = color
    g.lineWidth = size
    g.globalAlpha = alpha
  }
  fill(paper)
  g.fillRect(0, 0, W, H + 1)
  const sunX = seed === 19 ? 686 : 180 + rnd() * 630,
    sunY = 121 + rnd() * 72,
    R = 69 + 32 * rnd()
  const phase = seed === 19 ? 1.7 : rnd() * PI * 2
  const lean = seed % 2 === 0 ? -1 : 1
  // High, broken horizontal bands of the first ink.
  for (let i = 0; i < 1100; i++) {
    if (sliced && i % 64 === 0) yield
    const x = rnd() * W,
      y = rnd() * 300
    fill(inks[3], 0.015 + 0.07 * rnd())
    g.fillRect(x, y, rnd() * 130, 0.5 + rnd() * 1.6)
  }
  fill(sun)
  disk(sunX, sunY, R)
  g.save()
  g.clip()
  for (let i = 0; i < 100; i++) {
    const f = rnd(),
      y = sunY - R + f * R * 2
    fill(paper, 0.05 + 0.3 * f * f)
    g.fillRect(sunX - R - 4 + rnd() * R * 1.2, y, 10 + rnd() * 175, 0.65 + rnd() * 1.1)
  }
  g.restore()
  // Curves alternate between transparent engraved ridges and solid silhouettes.
  function stroke(values) {
    g.beginPath()
    for (let j = 0; j < values.length; j++) g.lineTo(j * 4 - 8, values[j])
  }
  const layers = 5,
    amp = 0.35 + swell / 95
  for (let k = 0; k < layers; k++) {
    const a = phase + k * 1.51
    const b = rnd() * 6.28
    const freq = 0.0055 + 0.0028 * rnd()
    const height = 212 + k * 57
    const range = amp * (48 + k * 8)
    const lineColor = k === 0 ? inks[4] : paper
    const count = Math.round(density * (0.42 + k * 0.025))
    const ridge = (x, t) => {
      const u = (lean > 0 ? x : W - x) + t * 100 * sin(a) + t * 46 * cos(x * 0.007 + a)
      const swell1 = cos(u * freq + a)
      const swell2 = sin(u * 0.014 + b + t * 0.7) * 0.26 + 0.09 * sin(u * 0.024 + a)
      const crest = exp(-(((u - (k % 2 === 0 ? 195 : 755)) / 194) ** 2))
      return (
        height +
        range * (swell1 * 0.69 + swell2 - 0.76 * crest) +
        t * 225 +
        2.2 * sin(x * 0.041 + a + t * 12) +
        1.1 * sin(x * 0.072 + a + t * 10)
      )
    }
    const row = new Float32Array(255)
    for (let i = 0; i < row.length; i++) row[i] = ridge(i * 4 - 8, 0)
    stroke(row)
    g.lineTo(W + 10, H + 150)
    g.lineTo(-10, H + 150)
    g.closePath()
    fill(inks[k + 2])
    g.fill()
    g.save()
    g.clip()
    const prev = row.slice()
    for (let j = 1; j <= count; j++) {
      if (sliced) yield
      const t = (j - 0.7) / count
      for (let i = 0; i < row.length; i++) {
        row[i] = Math.max(prev[i] + 0.55, ridge(i * 4 - 8, t))
        prev[i] = row[i]
      }
      stroke(row)
      const thin = 0.55 + Math.min(1.8, 60 / density) + rnd() * 0.45
      brush(lineColor, thin, 0.28 + 0.5 * rnd())
      g.stroke()
      if (j % 8 === 0) {
        brush(inks[6], thin * 0.66, 0.28)
        g.stroke()
      }
    }
    g.restore()
  }
  // A few gulls establish scale.
  g.lineCap = 'round'
  for (let k = 0; k < 4; k++) {
    const x = (sunX > 510 ? 194 : 712) + k * 32 + 18 * rnd(),
      y = 78 + 36 * rnd()
    const w = 6 + rnd() * 6
    brush(inks[6], 1.85, 0.98)
    g.beginPath()
    g.moveTo(x - w, y - 3)
    g.quadraticCurveTo(x - 4, y - 4, x, y + 2)
    g.quadraticCurveTo(x + 3, y - 4, x + w, y - 6)
    g.stroke()
  }
  // A fixed paper grain tile stays stable through edits. Thumbnails skip it.
  if (width >= 700) {
    if (sliced) yield
    const grain = noise(9182)
    const tile =
      typeof document === 'undefined' ? new OffscreenCanvas(241, 241) : document.createElement('canvas')
    tile.width = tile.height = 241
    const ctx = tile.getContext('2d'),
      pixels = ctx.createImageData(241, 241)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const v = grain() < 0.5 ? 0 : 255
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v
      pixels.data[i + 3] = Math.floor(grain() ** 2 * (v ? 35 : 30))
    }
    ctx.putImageData(pixels, 0, 0)
    g.resetTransform()
    fill(g.createPattern(tile, 'repeat'))
    g.fillRect(0, 0, canvas.width, canvas.height)
  }
}

function printWorker(render) {
  self.onmessage = async ({ data: { item, inks } }) => {
    try {
      const paper = new OffscreenCanvas(1, 1)
      render(paper, item, 4000, inks).next()
      self.postMessage(await paper.convertToBlob({ type: 'image/png' }))
    } catch {
      self.postMessage(null)
    }
  }
}

// Only bundled code goes into the worker. Draft values travel separately
// through structured clone, never through JavaScript source.
async function inWorker(item, signal) {
  const source = new Blob(['(', printWorker.toString(), ')(', paint.toString(), ')'], {
    type: 'text/javascript'
  })
  const url = URL.createObjectURL(source)
  let worker, cancel
  try {
    worker = new Worker(url)
    return await new Promise((resolve) => {
      cancel = () => resolve(null)
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = (e) => resolve(e.data)
      worker.onerror = worker.onmessageerror = cancel
      worker.postMessage({ item, inks: palettes[item.palette] })
    })
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}

export async function printPNG(item, signal) {
  if (signal.aborted) return null
  if (
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    OffscreenCanvas.prototype.convertToBlob
  ) {
    // Some hosts allow canvas but disallow workers created from a blob.
    const file = await inWorker(item, signal).catch(() => null)
    if (file || signal.aborted) return file
  }
  // Keep one iterator so yielding cannot reset the noise sequence, drawing
  // state or clipping path. Previews and dedicated workers run in one pass.
  await new Promise((resolve) => setTimeout(resolve, 30))
  if (signal.aborted) return null
  const paper = document.createElement('canvas')
  try {
    const rows = paint(paper, item, 4000, palettes[item.palette], true)
    let deadline = performance.now() + 8
    let batch = 0
    while (!rows.next().done) {
      if (++batch < 12 && performance.now() < deadline) continue
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (signal.aborted) return null
      deadline = performance.now() + 8
      batch = 0
    }
    if (signal.aborted) return null
    return await new Promise((resolve) => paper.toBlob(resolve, 'image/png'))
  } finally {
    paper.width = 0
  }
}
