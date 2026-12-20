// Modelin dokuları: görsel dosyası yerine tarayıcıda çizilir.
import * as THREE from 'three'

function canvas(w, h, draw) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d'), w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

const repeat = (t, x, y) => {
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(x, y)
  return t
}

// Sabit tohumlu rastgelelik: model her açılışta aynı görünsün.
function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
}

function speckle(g, w, h, r, n, alpha) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = r() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`
    const s = 1 + r() * 3
    g.fillRect(r() * w, r() * h, s, s)
  }
}

export const tiles = () =>
  repeat(
    canvas(512, 512, (g, w, h) => {
      const r = rng(7)
      const n = 4
      const s = w / n
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const v = 214 + Math.floor(r() * 12)
          g.fillStyle = `rgb(${v},${v + 2},${v + 3})`
          g.fillRect(x * s, y * s, s, s)
        }
      g.strokeStyle = '#7f868a'
      g.lineWidth = 5
      for (let i = 0; i <= n; i++) {
        g.beginPath()
        g.moveTo(i * s, 0)
        g.lineTo(i * s, h)
        g.moveTo(0, i * s)
        g.lineTo(w, i * s)
        g.stroke()
      }
    }),
    0.5,
    0.5
  )

export const bricks = () =>
  repeat(
    canvas(512, 512, (g, w, h) => {
      const r = rng(11)
      g.fillStyle = '#a39a92'
      g.fillRect(0, 0, w, h)
      const rows = 12
      const bh = h / rows
      const bw = w / 5
      const colors = ['#8a3b2c', '#7c3326', '#964434', '#6d2d22', '#83382a', '#4c2a24']
      for (let y = 0; y < rows; y++)
        for (let x = -1; x < 6; x++) {
          // Doku yan yana dizilince dikiş görünmesin: son tuğla ilkinin devamıdır.
          g.fillStyle = colors[(y * 7 + ((x + 5) % 5) * 3 + y * x * 0) % colors.length]
          g.fillRect(x * bw + (y % 2 ? bw / 2 : 0) + 2.5, y * bh + 2.5, bw - 5, bh - 5)
        }
      speckle(g, w, h, r, 2500, 0.06)
    }),
    0.5,
    0.5
  )

export const concrete = (base, seed = 3) =>
  repeat(
    canvas(256, 256, (g, w, h) => {
      g.fillStyle = base
      g.fillRect(0, 0, w, h)
      speckle(g, w, h, rng(seed), 1600, 0.035)
    }),
    0.4,
    0.4
  )

export const wood = () =>
  canvas(256, 256, (g, w, h) => {
    const r = rng(5)
    g.fillStyle = '#8f5a30'
    g.fillRect(0, 0, w, h)
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = r() > 0.5 ? 'rgba(60,30,10,.22)' : 'rgba(210,150,90,.18)'
      g.lineWidth = 1 + r() * 2
      const y = r() * h
      g.beginPath()
      g.moveTo(0, y)
      g.bezierCurveTo(w / 3, y + r() * 8 - 4, (w * 2) / 3, y + r() * 8 - 4, w, y)
      g.stroke()
    }
  })

function stripes(g, x, y, w, h) {
  g.save()
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
  g.fillStyle = '#e5a823'
  g.fillRect(x, y, w, h)
  g.fillStyle = '#17181a'
  for (let i = -h; i < w + h; i += 44) {
    g.beginPath()
    g.moveTo(x + i, y + h)
    g.lineTo(x + i + 22, y + h)
    g.lineTo(x + i + 22 + h, y)
    g.lineTo(x + i + h, y)
    g.fill()
  }
  g.restore()
}

export const hazard = () => repeat(canvas(264, 32, (g, w, h) => stripes(g, 0, 0, w, h)), 1, 1)

function sign(draw) {
  return canvas(512, 420, (g, w, h) => {
    stripes(g, 0, 0, w, h)
    g.fillStyle = '#f1f1ee'
    g.fillRect(38, 38, w - 76, h - 76)
    g.fillStyle = '#17181a'
    g.strokeStyle = '#17181a'
    draw(g)
  })
}

export const paintSign = () =>
  sign((g) => {
    g.fillRect(170, 95, 70, 34)
    g.beginPath()
    g.roundRect(135, 136, 165, 62, 12)
    g.fill()
    g.fillRect(300, 150, 26, 34)
    g.beginPath()
    g.moveTo(160, 198)
    g.lineTo(218, 198)
    g.lineTo(200, 318)
    g.lineTo(140, 318)
    g.fill()
    g.lineWidth = 9
    g.beginPath()
    g.arc(226, 212, 27, -0.5, 2.1)
    g.stroke()
    for (let c = 0; c < 5; c++)
      for (let r = 0; r <= c; r++) {
        g.beginPath()
        g.arc(346 + c * 19, 167 + (r - c / 2) * 23, 5.5, 0, 7)
        g.fill()
      }
  })

export const weldSign = () =>
  sign((g) => {
    g.beginPath()
    g.moveTo(262, 88)
    g.lineTo(338, 88)
    g.lineTo(378, 138)
    g.lineTo(378, 250)
    g.lineTo(334, 326)
    g.lineTo(266, 326)
    g.lineTo(222, 250)
    g.lineTo(222, 138)
    g.fill()
    g.strokeStyle = '#f1f1ee'
    g.lineWidth = 11
    g.beginPath()
    g.roundRect(258, 150, 84, 46, 8)
    g.stroke()
    for (let i = 0; i < 9; i++) {
      const a = Math.PI / 2 + (i / 8) * Math.PI
      const l = i % 2 ? 60 : 96
      g.beginPath()
      g.moveTo(205 + Math.cos(a) * l, 238 + Math.sin(a) * l)
      g.lineTo(205 + Math.cos(a + 0.5) * 14, 238 + Math.sin(a + 0.5) * 14)
      g.lineTo(205 + Math.cos(a - 0.5) * 14, 238 + Math.sin(a - 0.5) * 14)
      g.fill()
    }
  })

const waves = (g, x, y, k) => {
  g.lineCap = 'round'
  g.beginPath()
  g.arc(x, y, 8 * k, 0, 7)
  g.fill()
  for (let i = 1; i <= 3; i++)
    for (const a of [0, Math.PI]) {
      g.beginPath()
      g.arc(x, y, (14 + i * 14) * k, a - 0.75, a + 0.75)
      g.stroke()
    }
}

export const rfid = () =>
  canvas(300, 440, (g, w, h) => {
    g.fillStyle = '#0f55a8'
    g.fillRect(0, 0, w, h)
    g.strokeStyle = '#5c9be0'
    g.lineWidth = 2.5
    for (let i = 0; i < 5; i++) {
      g.beginPath()
      g.roundRect(18 + i * 7, 150 + i * 7, w - 36 - i * 14, h - 172 - i * 14, 18)
      g.stroke()
    }
    g.fillStyle = '#17181a'
    g.fillRect(118, 52, 62, 62)
    g.fillStyle = '#d9dcdf'
    g.fillRect(206, 64, 40, 22)
    for (let i = 0; i < 8; i++) g.fillRect(76, 34 + i * 12, 10, 6)
    for (const [x, y] of [[26, 26], [w - 26, 26], [26, h - 26], [w - 26, h - 26]]) {
      g.beginPath()
      g.arc(x, y, 14, 0, 7)
      g.fill()
    }
    g.strokeStyle = g.fillStyle = '#f2f5f8'
    g.lineWidth = 9
    waves(g, w / 2, 290, 1.5)
  })

export const tapHere = () =>
  canvas(300, 270, (g, w, h) => {
    g.fillStyle = '#eceeec'
    g.fillRect(0, 0, w, h)
    g.strokeStyle = g.fillStyle = '#17181a'
    g.lineWidth = 9
    waves(g, w / 2, h / 2, 1.5)
  })

export const footprint = () =>
  canvas(128, 256, (g) => {
    g.fillStyle = '#e9eae8'
    g.beginPath()
    g.ellipse(64, 84, 40, 72, 0.08, 0, 7)
    g.fill()
    g.beginPath()
    g.ellipse(68, 206, 30, 34, 0, 0, 7)
    g.fill()
  })

export const puff = () =>
  canvas(64, 64, (g) => {
    const f = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    f.addColorStop(0, 'rgba(255,255,255,.9)')
    f.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = f
    g.fillRect(0, 0, 64, 64)
  })
