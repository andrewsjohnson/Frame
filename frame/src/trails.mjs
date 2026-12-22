// Deterministic demo library. Geometry is independent of ink and of the canvas.
export function trace(count, seed = 4021) {
  if (count < 1 || count > 512) throw Error('trace expects 1 to 512 paths')
  const phase = seed === 4021 ? 0 : seed % 13
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const lines = []
  const vortices = [
    [245 + phase * 12, 129 + phase * 6, 144 + phase * 4],
    [591 + phase * 4, 225 - phase * 7, -170],
    [800, 30, 74],
    [-42, 332, -80]
  ]
  for (let i = 0; i < count; i++) {
    const x = rnd() * 900 - 50,
      y = rnd() * 430 - 40
    const opacity = 0.16 + 0.84 * rnd(),
      width = 0.48 + 1.4 * rnd()
    const n = 140 + Math.floor(125 * rnd()),
      points = new Float32Array(4 * n + 2)
    points[n * 2] = x
    points[n * 2 + 1] = y
    for (const direction of [-1, 1]) {
      let u = x,
        v = y
      for (let j = 1; j <= n; j++) {
        let dx = 0.87,
          dy = 0.3 * Math.sin(u * 0.016) + 0.37 * Math.cos(v * 0.026 + u * 0.007)
        for (const [a, b, strength] of vortices) {
          const d = (u - a) ** 2 + (v - b) ** 2 + 720
          dx -= (strength * (v - b)) / d
          dy += (strength * (u - a)) / d
        }
        const d = Math.hypot(dx, dy) + 0.03
        u += (direction * 2.16 * dx) / d
        v += (direction * 2.16 * dy) / d
        const k = 2 * (n + direction * j)
        points[k] = u
        points[k + 1] = v
      }
    }
    lines.push({ points, width, opacity })
  }
  return Object.freeze({ kind: 'Paths', count, lines })
}
export function paint(canvas, paths, ink, paper) {
  const g = canvas.getContext('2d')
  g.save()
  g.scale(canvas.width / 800, canvas.height / 350)
  g.fillStyle = paper ?? '#070d18'
  g.fillRect(0, 0, 800, 350)
  const gradient = g.createLinearGradient(15, 30, 780, 320)
  const hue = (k) => parseInt(ink.slice(k, k + 2), 16)
  const tint = 'rgb(' + [1, 3, 5].map((i) => Math.round(hue(i) * 0.36 + 156)).join(',') + ')'
  for (const [offset, color] of [
    [0, ink + '77'],
    [0.3, ink],
    [0.48, tint],
    [0.67, ink],
    [1, ink + '99']
  ])
    gradient.addColorStop(offset, color)
  g.lineCap = 'round'
  for (const p of paths.lines) {
    const a = p.points
    g.beginPath()
    g.moveTo(a[0], a[1])
    for (let j = 2; j < a.length; j += 2) g.lineTo(a[j], a[j + 1])
    if (paper) {
      // A single pigment printed on a flat ground. Keep the open spaces.
      g.strokeStyle = ink
      g.lineWidth = p.width * 0.74
      g.globalAlpha = 0.24 + p.opacity * 0.69
      g.stroke()
      continue
    }
    g.strokeStyle = ink
    g.lineWidth = p.width * 5
    g.globalAlpha = 0.048
    g.stroke()
    g.strokeStyle = gradient
    g.lineWidth = p.width
    g.globalAlpha = p.opacity * 0.85
    g.stroke()
    const i = 2 * Math.floor((a.length - 2) * p.opacity * 0.5)
    g.globalAlpha = p.opacity
    g.fillStyle = tint
    g.beginPath()
    g.arc(a[i], a[i + 1], 1.65, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}
