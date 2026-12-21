// Maketin 3D modeli. Ölçüler birim cinsinden: odalar 4,8 genişlik, koridor 2,4, derinlik 6, yükseklik 3.
// Eksenler: x sağa, y yukarı, z öne (açık yüz). Her parça kodla kurulur; model dosyası yoktur.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import * as tex from './textures.js'

const H = 3
const Z = 3 // derinliğin yarısı
const T = 0.16 // duvar kalınlığı
const HALL = 1.2 // koridorun yarısı
const ROOM = 4.8
const DOOR = { z0: 0.35, z1: 1.65, h: 2.15 }
const WIN = { z0: -0.55, z1: 1.75, y0: 0.95, y1: 2.45, r: 0.35 }
const DOOR_OPEN_MS = 5000

export const VIEWS = {
  corner: new THREE.Vector3(0.5, 0.74, 1),
  front: new THREE.Vector3(0, 0.42, 1),
}

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o })
const preventPageZoom = (event) => event.preventDefault()

function makeMaterials() {
  return {
    white: std('#eceeed', { roughness: 0.55 }),
    base: std('#ffffff', { map: tex.concrete('#b9bcbb', 9), roughness: 0.9 }),
    tile: std('#ffffff', { map: tex.tiles(), roughness: 0.3 }),
    brick: std('#ffffff', { map: tex.bricks(), roughness: 0.85 }),
    plaster: std('#ffffff', { map: tex.concrete('#c3c6c6', 4), roughness: 0.9 }),
    paintFloor: std('#ffffff', { map: tex.concrete('#9fb0ba', 6), roughness: 0.35 }),
    darkFloor: std('#ffffff', { map: tex.concrete('#4a4c50', 8), roughness: 0.75 }),
    wood: std('#ffffff', { map: tex.wood(), roughness: 0.65 }),
    steel: std('#8d949b', { metalness: 0.75, roughness: 0.35 }),
    darkSteel: std('#4c5157', { metalness: 0.6, roughness: 0.42 }),
    black: std('#1c1e21', { roughness: 0.42 }),
    blue: std('#1a5fd6', { roughness: 0.32 }),
    red: std('#d81f1a', { roughness: 0.28 }),
    doorBlue: std('#7f98a8', { roughness: 0.4, metalness: 0.2 }),
    yellow: std('#e8bf1f', { roughness: 0.6 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#bcd6e2', roughness: 0.05, transparent: true, opacity: 0.38, side: THREE.DoubleSide }),
    gold: std('#d3a94a', { metalness: 0.8, roughness: 0.35 }),
    pcbGreen: std('#12824a', { roughness: 0.4 }),
    pcbPurple: std('#5b2f95', { roughness: 0.4 }),
    sensorGrey: std('#b9c6ce'),
  }
}

/** rooms: gösterilecek odalar. Boyacıya yalnızca boya odası, kaynakçıya yalnızca kaynak odası çizilir. */
export function createFactory(host, { rooms, onFrame, reducedMotion }) {
  let renderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  } catch {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'default' })
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.86
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04)
  scene.environment = env.texture
  scene.environmentIntensity = 0.55

  const M = makeMaterials()
  const hasPaint = rooms.includes('paint-01')
  const hasWeld = rooms.includes('weld-01')
  const left = hasPaint ? -HALL - ROOM : -HALL
  const right = hasWeld ? HALL + ROOM : HALL

  // ---------------------------------------------------------------- yardımcılar
  const add = (obj, x = 0, y = 0, z = 0, parent = scene) => {
    obj.position.set(x, y, z)
    parent.add(obj)
    return obj
  }
  const mesh = (geo, mat, x, y, z, parent) => {
    const m = new THREE.Mesh(geo, mat)
    m.castShadow = m.receiveShadow = true
    return add(m, x, y, z, parent)
  }
  const box = (w, h, d, mat, x, y, z, parent) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent)
  const rbox = (w, h, d, r, mat, x, y, z, parent) => mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y, z, parent)
  const cyl = (r1, r2, h, mat, x, y, z, parent, seg = 28) =>
    mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat, x, y, z, parent)
  const group = (x, y, z, parent) => add(new THREE.Group(), x, y, z, parent)
  const tube = (points, r, mat, parent) => {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.12)
    return mesh(new THREE.TubeGeometry(curve, points.length * 14, r, 7), mat, 0, 0, 0, parent)
  }
  const decal = (map, w, h, o = {}) =>
    new THREE.Mesh(new THREE.PlaneGeometry(w, h), std('#ffffff', { map, roughness: 0.7, ...o }))

  /** Yan duvar (z–y düzleminde şekil); x0'dan sola doğru kalınlık alır. Sağ ve sol yüzü ayrı kaplanabilir. */
  const sideWall = (shape, x0, t, rightFace, leftFace = rightFace) => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false })
    const [lid, edge] = geo.groups // kapakların ilk yarısı sağ yüz, ikinci yarısı sol yüz
    geo.clearGroups()
    geo.addGroup(0, lid.count / 2, 0)
    geo.addGroup(lid.count / 2, lid.count / 2, 1)
    geo.addGroup(edge.start, edge.count, 2)
    const m = mesh(geo, [rightFace, leftFace, M.white], x0, 0, 0)
    m.rotation.y = -Math.PI / 2
    return m
  }
  const plainWall = () => new THREE.Shape([[-Z, 0], [Z, 0], [Z, H], [-Z, H]].map((p) => new THREE.Vector2(...p)))
  const doorWall = () =>
    new THREE.Shape(
      [[-Z, 0], [DOOR.z0, 0], [DOOR.z0, DOOR.h], [DOOR.z1, DOOR.h], [DOOR.z1, 0], [Z, 0], [Z, H], [-Z, H]].map(
        (p) => new THREE.Vector2(...p)
      )
    )
  const roundRect = (Cls, x0, y0, x1, y1, r) => {
    const s = new Cls()
    s.moveTo(x0 + r, y0)
    s.lineTo(x1 - r, y0)
    s.quadraticCurveTo(x1, y0, x1, y0 + r)
    s.lineTo(x1, y1 - r)
    s.quadraticCurveTo(x1, y1, x1 - r, y1)
    s.lineTo(x0 + r, y1)
    s.quadraticCurveTo(x0, y1, x0, y1 - r)
    s.lineTo(x0, y0 + r)
    s.quadraticCurveTo(x0, y0, x0 + r, y0)
    return s
  }

  // ---------------------------------------------------------------- gövde
  const W = right - left
  const mid = (left + right) / 2
  box(W + 2 * T + 0.3, 0.36, 2 * Z + T + 0.4, M.base, mid, -0.22, 0)
  const floor = (x0, x1, mat) => {
    const geo = new THREE.BoxGeometry(x1 - x0, 0.04, 2 * Z)
    const uv = geo.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0), uv.getY(i) * 2 * Z)
    mesh(geo, mat, (x0 + x1) / 2, -0.02, 0).castShadow = false
  }
  const backWall = (x0, x1, mat) => {
    const s = new THREE.Shape([[x0, 0], [x1, 0], [x1, H], [x0, H]].map((p) => new THREE.Vector2(...p)))
    mesh(new THREE.ExtrudeGeometry(s, { depth: T, bevelEnabled: false }), [mat, M.white], 0, 0, -Z - T)
  }
  box(W + 2 * T, 0.1, T + 0.04, M.white, mid, H + 0.02, -Z - T / 2) // arka duvarın üst pervazı

  floor(-HALL, HALL, M.darkFloor)
  backWall(-HALL, HALL, M.plaster)

  /** Köşeleri (x0,z0)-(x1,z1) olan uyarı şeridi çerçevesi. */
  const hazardMap = tex.hazard()
  const hazardFrame = (x0, z0, x1, z1) => {
    const strip = (len, x, z, rot) => {
      const map = hazardMap.clone()
      map.repeat.set(len / 1.1, 1)
      const p = decal(map, len, 0.13)
      p.receiveShadow = true
      p.rotation.set(-Math.PI / 2, 0, rot)
      add(p, x, 0.006, z)
    }
    strip(x1 - x0, (x0 + x1) / 2, z0, 0)
    strip(x1 - x0, (x0 + x1) / 2, z1, 0)
    strip(z1 - z0, x0, (z0 + z1) / 2, Math.PI / 2)
    strip(z1 - z0, x1, (z0 + z1) / 2, Math.PI / 2)
  }
  const wallSign = (map, x) => {
    rbox(1.5, 1.23, 0.05, 0.02, M.white, x, 1.95, -Z + 0.03)
    add(decal(map, 1.46, 1.2), x, 1.95, -Z + 0.061)
  }

  /** Mavi servo; kolu z ekseninde döner. */
  const servo = (parent, x, y, z, rotY) => {
    const g = group(x, y, z, parent)
    g.scale.setScalar(1.45)
    g.rotation.y = rotY
    rbox(0.3, 0.42, 0.34, 0.02, M.blue, 0, 0, 0, g)
    box(0.07, 0.62, 0.34, M.blue, -0.05, 0, 0, g)
    const shaft = cyl(0.1, 0.1, 0.1, M.blue, -0.2, 0.08, 0, g)
    shaft.rotation.z = Math.PI / 2
    const horn = group(-0.28, 0.08, 0, g)
    rbox(0.04, 0.8, 0.1, 0.018, M.white, 0, 0, 0, horn)
    return horn
  }

  /** Beton kaide üstünde devre kartı; LED'i bağlantı durumunu gösterir. */
  const board = (x, z, pcb) => {
    box(0.85, 0.38, 1.35, M.plaster, x, 0.19, z)
    const g = group(x, 0.5, z)
    box(0.6, 0.05, 1.15, pcb, 0, 0, 0, g)
    box(0.36, 0.08, 0.34, M.steel, 0, 0.06, -0.34, g)
    box(0.2, 0.05, 0.2, M.black, 0, 0.05, 0.08, g)
    box(0.2, 0.09, 0.16, M.steel, 0, 0.06, 0.5, g)
    for (const sx of [-0.26, 0.26]) {
      box(0.06, 0.07, 1.02, M.black, sx, 0.05, 0, g)
      for (let i = 0; i < 14; i++) box(0.022, 0.08, 0.022, M.gold, sx, 0.11, -0.47 + i * 0.072, g)
    }
    for (const sx of [-0.25, 0.25]) for (const sz of [-0.52, 0.52]) cyl(0.025, 0.025, 0.12, M.gold, sx, -0.06, sz, g, 10)
    const led = std('#333333', { emissive: '#000000' })
    box(0.06, 0.05, 0.06, led, 0.13, 0.06, 0.26, g)
    return led
  }
  const CABLES = ['#d9312a', '#e8742a', '#efc22f', '#2d9b50'].map((c) => std(c, { roughness: 0.45 }))
  const cables = (points, gap = [0, 0, 0.055]) =>
    CABLES.forEach((mat, i) =>
      tube(points.map(([x, y, z]) => [x + gap[0] * i, y + gap[1] * i, z + gap[2] * i]), 0.024, mat)
    )

  // ---------------------------------------------------------------- koridor
  for (const x of [-HALL + 0.12, HALL - 0.12]) box(0.09, 0.012, 2 * Z, M.yellow, x, 0.004, 0).castShadow = false
  const foot = tex.footprint()
  ;[[-0.18, 2.3], [0.22, 1.65], [-0.18, 1.0], [0.22, 0.35], [-0.18, -0.3]].forEach(([x, z], i) => {
    const p = decal(foot, 0.3, 0.58, { transparent: true })
    p.rotation.set(-Math.PI / 2, 0, i % 2 ? -0.08 : 0.08)
    add(p, x, 0.008, z)
  })
  rbox(0.96, 1.4, 0.06, 0.02, M.blue, 0, 1.98, -Z + 0.04)
  add(decal(tex.rfid(), 0.92, 1.36, { roughness: 0.35 }), 0, 1.98, -Z + 0.072)
  add(decal(tex.tapHere(), 0.82, 0.72), 0, 0.82, -Z + 0.01)
  ;['#7a4a2a', '#d9312a', '#e8742a', '#efc22f', '#2d9b50', '#eeeeee'].forEach((c, i) => {
    const x = -0.15 + i * 0.06
    tube([[x, 2.62, -Z + 0.09], [x * 0.8, 2.8, -Z + 0.13], [x * 0.8, H, -Z + 0.06]], 0.02, std(c))
  })

  // ---------------------------------------------------------------- odalar (ortak)
  const state = {}
  const puffMap = tex.puff()
  const ROOM_X = { 'paint-01': -HALL - ROOM / 2, 'weld-01': HALL + ROOM / 2 }

  const makeRoom = (dev, wallMat, floorMat) => {
    const s = dev === 'paint-01' ? -1 : 1 // oda koridorun hangi tarafında
    const cx = ROOM_X[dev]
    floor(cx - ROOM / 2, cx + ROOM / 2, floorMat)
    backWall(cx - ROOM / 2, cx + ROOM / 2, wallMat)
    for (const [x, d] of [[cx, 0]]) box(ROOM, 0.12, 0.03, M.darkSteel, x, 0.06, -Z + 0.015 + d)
    hazardFrame(cx - 1.65, 0.1, cx + 1.65, 2.65)

    // koridorla aradaki duvar: iki yüzü farklı kaplama, ortasında kapı boşluğu
    const inner = s * HALL
    if (s < 0) sideWall(doorWall(), inner, T, M.plaster, wallMat)
    else sideWall(doorWall(), inner + T, T, wallMat, M.plaster)

    const dw = DOOR.z1 - DOOR.z0
    const door = group(inner, 0, DOOR.z0)
    box(0.06, DOOR.h - 0.75, dw - 0.04, M.doorBlue, 0, (DOOR.h - 0.75) / 2, dw / 2, door)
    box(0.06, 0.16, dw - 0.04, M.doorBlue, 0, DOOR.h - 0.1, dw / 2, door)
    for (const z of [0.16, dw - 0.18]) box(0.06, 0.62, 0.28, M.doorBlue, 0, DOOR.h - 0.46, z, door)
    box(0.02, 0.6, dw - 0.6, M.glass, 0, DOOR.h - 0.46, dw / 2, door).castShadow = false
    const knob = cyl(0.025, 0.025, 0.34, M.steel, 0, 1.0, dw - 0.2, door, 10)
    knob.rotation.z = Math.PI / 2
    for (const x of [-0.17, 0.17]) {
      const k = cyl(0.075, 0.075, 0.07, M.black, x, 1.0, dw - 0.2, door, 18)
      k.rotation.z = Math.PI / 2
    }
    const doorServo = servo(scene, inner + s * (T + 0.22), 1.55, DOOR.z1 + 0.65, s < 0 ? 0 : Math.PI)

    // alarm lambası ve tehlike ışığı
    const lamp = std('#5a1512', { emissive: '#000000', roughness: 0.3 })
    cyl(0.13, 0.15, 0.06, M.black, cx - s * 1.6, H - 0.35, -Z + 0.1).rotation.x = Math.PI / 2
    mesh(new THREE.SphereGeometry(0.12, 20, 14), lamp, cx - s * 1.6, H - 0.35, -Z + 0.15)
    const glow = add(new THREE.PointLight('#ff2a1a', 0, 9, 1.4), cx, 2.3, 0.4)

    // gaz bulutu: uyarı ve tehlikede görünür
    const N = 46
    const pos = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      pos[i * 3] = cx + (Math.random() - 0.5) * (ROOM - 0.9)
      pos[i * 3 + 1] = Math.random() * 2.6
      pos[i * 3 + 2] = (Math.random() - 0.5) * (2 * Z - 1)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const gas = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ map: puffMap, size: 1.5, transparent: true, opacity: 0, depthWrite: false })
    )
    gas.frustumCulled = false
    scene.add(gas)

    // içerideki kişiler (en çok 6 figür)
    // Boya odasında kovaların, kaynak odasında masanın olmadığı yerler.
    const spots = s < 0 ? [[0.5, 1.2], [1.2, 2.1], [1.0, 0.5], [-0.1, 0.7], [1.35, 1.3], [0.55, 2.3]] : [[-0.9, 1.7], [0.1, 1.0], [1.0, 1.9], [-0.2, 2.3], [0.9, 0.6], [-1.2, 0.7]]
    const people = spots.map(([x, z], i) => {
      const g = group(cx + x, 0, z)
      const suit = s < 0 ? M.white : M.darkSteel
      for (const lx of [-0.09, 0.09]) cyl(0.075, 0.07, 0.6, suit, lx, 0.32, 0, g, 12)
      mesh(new THREE.CapsuleGeometry(0.19, 0.36, 6, 16), suit, 0, 0.86, 0, g)
      cyl(0.205, 0.205, 0.26, M.yellow, 0, 0.92, 0, g, 20)
      for (const ax of [-1, 1]) {
        const arm = mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 10), suit, ax * 0.26, 0.86, 0.02, g)
        arm.rotation.z = ax * 0.16
      }
      mesh(new THREE.SphereGeometry(0.145, 20, 16), std('#d9a47c'), 0, 1.3, 0, g)
      mesh(new THREE.SphereGeometry(0.17, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.yellow, 0, 1.34, 0, g)
      cyl(0.2, 0.2, 0.02, M.yellow, 0, 1.34, 0.02, g, 20)
      g.rotation.y = i * 1.3 - 0.6
      g.visible = false
      return g
    })
    state[dev] = {
      s, cx, door, doorServo, lamp, glow, gas, people, doorUntil: 0, doorA: 0, gasA: 0,
      target: { level: null, online: false, fan: false, deg: 0 },
    }
    return state[dev]
  }

  // ---------------------------------------------------------------- boya odası
  if (hasPaint) {
    const room = makeRoom('paint-01', M.tile, M.paintFloor)
    sideWall(plainWall(), left, T, M.tile)
    wallSign(tex.paintSign(), -3.2)

    // fan
    const fan = group(left + 0.03, 2.0, -1.75)
    fan.rotation.y = Math.PI / 2
    const frame = roundRect(THREE.Shape, -0.72, -0.72, 0.72, 0.72, 0.1)
    const hole = new THREE.Path()
    hole.absarc(0, 0, 0.64, 0, Math.PI * 2, true)
    frame.holes.push(hole)
    mesh(new THREE.ExtrudeGeometry(frame, { depth: 0.42, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, curveSegments: 40 }), M.black, 0, 0, 0, fan)
    mesh(new THREE.CircleGeometry(0.66, 40), std('#0b0c0d'), 0, 0, 0.01, fan)
    for (const x of [-0.6, 0.6]) for (const y of [-0.6, 0.6]) cyl(0.065, 0.065, 0.03, M.steel, x, y, 0.45, fan, 18).rotation.x = Math.PI / 2
    const rotor = group(0, 0, 0.25, fan)
    cyl(0.2, 0.2, 0.2, M.darkSteel, 0, 0, 0.02, rotor).rotation.x = Math.PI / 2
    const bladeShape = new THREE.Shape()
    bladeShape.moveTo(0.16, -0.07)
    bladeShape.quadraticCurveTo(0.42, -0.2, 0.6, -0.05)
    bladeShape.quadraticCurveTo(0.62, 0.12, 0.54, 0.2)
    bladeShape.quadraticCurveTo(0.36, 0.06, 0.16, 0.08)
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.02, bevelEnabled: false })
    const bladeMat = std('#3a3e44', { roughness: 0.35 })
    for (let i = 0; i < 7; i++) {
      const arm = group(0, 0, 0, rotor)
      arm.rotation.z = (i / 7) * Math.PI * 2
      mesh(bladeGeo, bladeMat, 0, 0, 0, arm).rotation.x = 0.5
    }
    room.rotor = rotor
    room.spin = 0

    // gaz ve sıcaklık sensörleri
    rbox(0.16, 0.75, 0.5, 0.03, M.sensorGrey, left + 0.1, 1.62, -0.45)
    for (let i = 0; i < 6; i++) for (const dz of [-0.11, 0.11]) box(0.02, 0.045, 0.16, M.black, left + 0.185, 1.42 + i * 0.085, -0.45 + dz)
    rbox(0.05, 0.7, 0.42, 0.02, M.pcbPurple, left + 0.06, 1.5, 0.3)
    box(0.1, 0.17, 0.17, M.black, left + 0.12, 1.5, 0.3)

    // tezgâh
    const bx = left + 0.62
    box(0.95, 0.08, 2.1, M.wood, bx, 0.95, 0.75)
    box(0.05, 0.16, 2.1, M.wood, left + 0.16, 1.05, 0.75)
    for (const x of [-0.4, 0.4]) for (const z of [-0.95, 0.95]) box(0.07, 0.92, 0.07, M.darkSteel, bx + x, 0.46, 0.75 + z)
    const can = (x, y, z, r, h, color) => {
      cyl(r, r, h, M.steel, x, y + h / 2, z)
      const paint = std(color, { roughness: 0.2 })
      cyl(r * 0.97, r * 0.97, 0.02, paint, x, y + h, z)
      const rim = mesh(new THREE.TorusGeometry(r, r * 0.07, 8, 28), paint, x, y + h, z)
      rim.rotation.x = Math.PI / 2
    }
    can(bx - 0.1, 0.99, 1.45, 0.14, 0.22, '#d8201c')
    can(bx - 0.18, 0.99, 1.05, 0.14, 0.22, '#e9ebea')
    can(bx + 0.14, 0.99, 0.95, 0.15, 0.22, '#e0b22a')
    const tape = mesh(new THREE.TorusGeometry(0.11, 0.05, 12, 28), M.white, bx + 0.12, 1.04, 0.45)
    tape.rotation.x = Math.PI / 2
    cyl(0.12, 0.12, 0.28, M.darkSteel, bx - 0.02, 1.13, -0.02)
    ;['#2b6fd0', '#d8a12a', '#7a4a2a', '#c9332b'].forEach((c, i) => {
      const a = (i / 4) * Math.PI * 2
      const b = cyl(0.016, 0.016, 0.5, M.wood, bx - 0.02 + Math.cos(a) * 0.06, 1.42, -0.02 + Math.sin(a) * 0.06, undefined, 8)
      b.rotation.set(Math.sin(a) * 0.15, 0, -Math.cos(a) * 0.15)
      mesh(new THREE.SphereGeometry(0.035, 10, 8), std(c), bx - 0.02 + Math.cos(a) * 0.1, 1.68, -0.02 + Math.sin(a) * 0.1)
    })

    // boya kovaları
    const bucket = (x, z, r, h, color) => {
      cyl(r, r * 0.88, h, M.white, x, h / 2, z)
      const paint = std(color, { roughness: 0.15 })
      cyl(r * 0.94, r * 0.94, 0.02, paint, x, h + 0.002, z)
      mesh(new THREE.TorusGeometry(r, 0.025, 10, 36), M.white, x, h, z).rotation.x = Math.PI / 2
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2
        const l = h * (0.16 + ((i * 37) % 11) / 26)
        const d = mesh(new THREE.CapsuleGeometry(r * 0.13, l, 4, 8), paint, x + Math.cos(a) * r * 0.95, h - l / 2 - 0.02, z + Math.sin(a) * r * 0.95)
        d.scale.z = d.scale.x = 0.75
      }
      const handle = mesh(new THREE.TorusGeometry(r * 1.03, 0.012, 6, 30, Math.PI), M.steel, x, h * 0.86, z)
      handle.rotation.set(2.2, 0, 0)
    }
    bucket(-4.35, 1.55, 0.4, 0.85, '#d8201c')
    bucket(-3.75, 2.2, 0.28, 0.58, '#1f62cf')

    // tahta kasa
    const crate = group(left + 0.62, 0, 2.45)
    for (let i = 0; i < 4; i++) {
      const y = 0.09 + i * 0.15
      for (const z of [-0.33, 0.33]) box(0.85, 0.11, 0.04, M.wood, 0, y, z, crate)
      for (const x of [-0.42, 0.42]) box(0.04, 0.11, 0.66, M.wood, x, y, 0, crate)
    }
    for (const x of [-0.38, 0.38]) for (const z of [-0.29, 0.29]) box(0.07, 0.58, 0.07, M.wood, x, 0.29, z, crate)
    box(0.8, 0.04, 0.6, M.wood, 0, 0.03, 0, crate)

    room.led = board(-2.55, -1.7, M.pcbGreen)
    cables([[-2.9, 0.05, -2.55], [-4.2, 0.05, -2.6], [-5.6, 0.05, -2.65], [-5.86, 0.3, -2.7], [-5.9, 1.5, -2.75], [-5.9, 2.75, -2.7]])
    cables([[-5.9, 1.1, -2.6], [-5.9, 1.05, -1.2], [-5.9, 1.1, 0.1]], [0, 0.055, 0])
    cables([[-2.2, 0.05, -2.2], [-1.6, 0.05, -1.4], [-1.45, 0.05, 0], [-1.42, 0.05, 2.1], [-1.42, 0.6, 2.2], [-1.42, 1.4, 2.2]])
  }

  // ---------------------------------------------------------------- kaynak odası
  if (hasWeld) {
    const room = makeRoom('weld-01', M.brick, M.darkFloor)
    wallSign(tex.weldSign(), 3.2)

    // pencereli duvar
    const wall = plainWall()
    wall.holes.push(roundRect(THREE.Path, WIN.z0, WIN.y0, WIN.z1, WIN.y1, WIN.r))
    sideWall(wall, right + T, T, M.plaster, M.brick)
    const ring = (x0, g, t, grow, mat) => {
      const s = roundRect(THREE.Shape, WIN.z0 - grow, WIN.y0 - grow, WIN.z1 + grow, WIN.y1 + grow, WIN.r + grow)
      s.holes.push(roundRect(THREE.Path, WIN.z0 + 0.07, WIN.y0 + 0.07, WIN.z1 - 0.07, WIN.y1 - 0.07, WIN.r - 0.04))
      const m = mesh(new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 16 }), mat, x0, 0, 0, g)
      m.rotation.y = -Math.PI / 2
      return m
    }
    ring(right, scene, 0.05, 0.08, M.white)
    // kanat: arka kenarından menteşeli, dışarı açılır
    const sash = group(right + T + 0.05, 0, WIN.z0)
    const sashIn = group(0, 0, -WIN.z0, sash)
    ring(0.03, sashIn, 0.06, 0.06, M.steel)
    const pane = mesh(
      new THREE.ShapeGeometry(roundRect(THREE.Shape, WIN.z0 + 0.05, WIN.y0 + 0.05, WIN.z1 - 0.05, WIN.y1 - 0.05, WIN.r), 16),
      M.glass, 0, 0, 0, sashIn
    )
    pane.rotation.y = -Math.PI / 2
    pane.castShadow = false
    room.sash = sash
    room.sashA = 0
    room.winServo = servo(scene, right - 0.24, 2.35, -1.3, 0)
    cables([[right - 0.06, 2.2, -1.2], [right - 0.06, 1.2, -1.25], [right - 0.08, 0.1, -1.4], [right - 0.5, 0.05, -2.4], [3.2, 0.05, -2.5], [2.7, 0.05, -2.3]], [0, 0, 0.05])

    // masa, maske, mengene, elektrotlar
    const tx = 4.75
    const tz = -1.35
    rbox(1.7, 0.07, 1.05, 0.015, M.darkSteel, tx, 0.98, tz)
    for (const x of [-0.77, 0.77]) for (const z of [-0.45, 0.45]) box(0.08, 0.95, 0.08, M.darkSteel, tx + x, 0.475, tz + z)
    const mask = group(tx - 0.35, 1.02, tz - 0.05)
    const shell = mesh(new THREE.SphereGeometry(0.34, 30, 22), M.black, 0, 0.34, 0, mask)
    shell.scale.set(0.86, 1.1, 0.92)
    rbox(0.4, 0.22, 0.08, 0.02, std('#3a3d42'), 0, 0.42, 0.29, mask)
    box(0.31, 0.13, 0.02, std('#0f3b2e', { roughness: 0.08, metalness: 0.3 }), 0, 0.42, 0.335, mask)
    for (const x of [-0.3, 0.3]) cyl(0.06, 0.06, 0.06, M.darkSteel, x, 0.36, 0, mask, 18).rotation.z = Math.PI / 2
    const vise = group(tx + 0.45, 1.02, tz + 0.1)
    rbox(0.4, 0.07, 0.3, 0.02, M.red, 0, 0.035, 0, vise)
    rbox(0.2, 0.2, 0.2, 0.03, M.red, 0, 0.15, 0, vise)
    rbox(0.14, 0.2, 0.34, 0.02, M.red, 0.1, 0.32, 0, vise)
    rbox(0.1, 0.2, 0.34, 0.02, M.red, -0.12, 0.32, 0, vise)
    cyl(0.022, 0.022, 0.32, M.steel, -0.3, 0.28, 0, vise, 10).rotation.z = Math.PI / 2
    cyl(0.014, 0.014, 0.26, M.steel, -0.44, 0.28, 0, vise, 8)
    for (let i = 0; i < 6; i++) {
      const rod = cyl(0.014, 0.014, 0.62, M.steel, tx + 0.02 + i * 0.02, 1.03 + (i % 2) * 0.02, tz + 0.36 - i * 0.02, undefined, 8)
      rod.rotation.set(0, 0.2 - i * 0.12, Math.PI / 2)
    }

    // yangın tüpü
    const ext = group(right - 0.42, 0, 2.35)
    cyl(0.22, 0.22, 0.85, M.red, 0, 0.47, 0, ext, 32)
    mesh(new THREE.SphereGeometry(0.22, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), M.red, 0, 0.895, 0, ext).scale.y = 0.75
    cyl(0.223, 0.223, 0.3, M.white, 0, 0.5, 0, ext, 32)
    cyl(0.225, 0.225, 0.06, M.black, 0, 0.03, 0, ext, 32)
    cyl(0.055, 0.07, 0.14, M.steel, 0, 1.1, 0, ext, 16)
    rbox(0.3, 0.04, 0.08, 0.015, M.black, -0.07, 1.2, 0, ext).rotation.z = 0.25
    tube([[-0.04, 1.12, 0.04], [-0.28, 1.1, 0.06], [-0.32, 0.8, 0.07], [-0.28, 0.35, 0.07]], 0.028, M.black, ext)

    room.led = board(2.45, -1.7, std('#17191c', { roughness: 0.4 }))
    cables([[2.1, 0.05, -2.1], [1.6, 0.05, -1.3], [1.46, 0.05, 0], [1.46, 0.05, 2.1], [1.46, 0.6, 2.2], [1.46, 1.4, 2.2]])
  }
  // Tek odalı görünümde koridorun öbür yanı düz duvardır.
  if (!hasPaint) sideWall(plainWall(), -HALL, T, M.plaster)
  if (!hasWeld) sideWall(plainWall(), HALL + T, T, M.plaster)

  // ---------------------------------------------------------------- ışık
  scene.add(new THREE.HemisphereLight('#ffffff', '#8a8f96', 0.7))
  const sun = new THREE.DirectionalLight('#fff6ea', 2.1)
  sun.position.set(mid + 4, 11, 9)
  sun.target.position.set(mid, 0, 0)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.03
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 8, bottom: -8, near: 1, far: 30 })
  scene.add(sun, sun.target)

  // ---------------------------------------------------------------- kamera
  const camera = new THREE.PerspectiveCamera(28, 1, 2, 120)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableZoom = true
  controls.zoomSpeed = 0.7
  controls.enablePan = false
  controls.enableDamping = true
  controls.minPolarAngle = 0.35
  controls.maxPolarAngle = 1.45
  controls.minAzimuthAngle = -1.25
  controls.maxAzimuthAngle = 1.25
  renderer.domElement.style.touchAction = 'pan-y' // telefonda dikey kaydırma sayfaya, yatay sürükleme modele
  renderer.domElement.addEventListener('wheel', preventPageZoom, { passive: false })

  const full = new THREE.Box3(new THREE.Vector3(left - 0.3, -0.4, -Z - 0.2), new THREE.Vector3(right + 0.3, H + 0.35, Z + 0.2))
  const boxOf = (dev) =>
    dev && state[dev]
      ? new THREE.Box3(new THREE.Vector3(state[dev].cx - ROOM / 2, 0, -Z), new THREE.Vector3(state[dev].cx + ROOM / 2, H + 0.6, Z))
      : full
  let view = { dir: VIEWS.corner, focus: null }
  let fly = null

  /** Verilen yönden bakınca kutunun tamamı kadraja sığacak en yakın kamera konumu. */
  const fit = (dir, b) => {
    const center = b.getCenter(new THREE.Vector3())
    const n = dir.clone().normalize()
    const probe = camera.clone()
    const p = new THREE.Vector3()
    let lo = 3
    let hi = 90
    for (let i = 0; i < 22; i++) {
      const d = (lo + hi) / 2
      probe.position.copy(center).addScaledVector(n, d)
      probe.lookAt(center)
      probe.updateMatrixWorld()
      let ok = true
      for (let c = 0; c < 8 && ok; c++) {
        p.set(c & 1 ? b.max.x : b.min.x, c & 2 ? b.max.y : b.min.y, c & 4 ? b.max.z : b.min.z).project(probe)
        ok = Math.abs(p.x) < 0.97 && Math.abs(p.y) < 0.95 && p.z < 1
      }
      if (ok) hi = d
      else lo = d
    }
    return { pos: center.clone().addScaledVector(n, hi), target: center }
  }
  const go = (next, instant) => {
    view = { ...view, ...next }
    const to = fit(view.dir, boxOf(view.focus))
    if (instant || reducedMotion) {
      camera.position.copy(to.pos)
      controls.target.copy(to.target)
      controls.update()
      fly = null
    } else fly = { from: { pos: camera.position.clone(), target: controls.target.clone() }, to, t: 0 }
  }
  controls.addEventListener('start', () => (fly = null))

  const resize = () => {
    const w = host.clientWidth
    const h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    go({}, true)
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)

  // ---------------------------------------------------------------- canlı durum
  const COLORS = { warn: new THREE.Color('#f09a2a'), danger: new THREE.Color('#ff3020') }
  const toScreen = (v) => {
    const p = v.clone().project(camera)
    return [((p.x + 1) / 2) * host.clientWidth, ((1 - p.y) / 2) * host.clientHeight]
  }
  const anchors = { 'central-01': new THREE.Vector3(0, H + 0.1, -Z) }
  for (const dev of rooms) anchors[dev] = new THREE.Vector3(state[dev].cx, H + 0.1, -Z)

  // Kişi etiketleri figürün baretinin hemen üstünde durur.
  for (const dev of rooms)
    state[dev].people.forEach((g, i) => (anchors[`${dev}/${i}`] = g.position.clone().setY(1.6)))

  const apply = (dev, t) => {
    const r = state[dev]
    if (!r) return
    r.target = t
    r.people.forEach((g, i) => (g.visible = i < t.people))
    r.led.emissive.set(t.online ? '#19ff6a' : '#ff2a1a')
    r.led.emissiveIntensity = t.online ? 2 : 0.8
    if (COLORS[t.level]) r.gas.material.color.copy(COLORS[t.level])
  }
  const openDoor = (dev) => {
    if (state[dev]) state[dev].doorUntil = performance.now() + DOOR_OPEN_MS
  }

  let raf = 0
  let shown = true
  let last = performance.now()
  const frame = (now) => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 5)
    for (const dev of rooms) {
      const r = state[dev]
      const t = r.target
      r.doorA += ((now < r.doorUntil ? 1.25 : 0) - r.doorA) * k
      r.door.rotation.y = -r.s * r.doorA
      r.doorServo.rotation.x = r.doorA
      if (r.rotor) {
        r.spin += ((t.fan && !reducedMotion ? 11 : 0) - r.spin) * Math.min(1, dt * 1.5)
        r.rotor.rotation.z -= r.spin * dt
      }
      if (r.sash) {
        r.sashA += (THREE.MathUtils.degToRad(Math.min(90, t.deg)) * 0.75 - r.sashA) * k
        r.sash.rotation.y = r.sashA
        r.winServo.rotation.x = r.sashA * 1.33
      }
      const danger = t.level === 'danger'
      const pulse = reducedMotion ? 0.8 : 0.55 + 0.45 * Math.sin(now / 190)
      r.glow.intensity = danger ? 26 * pulse : 0
      r.lamp.emissive.set(danger ? '#ff1a0a' : t.level === 'warn' ? '#ff9a1a' : '#000000')
      r.lamp.emissiveIntensity = danger ? 3 * pulse : 1.2
      r.gasA += ((danger ? 0.2 : t.level === 'warn' ? 0.11 : 0) - r.gasA) * k
      r.gas.material.opacity = r.gasA
      r.gas.visible = r.gasA > 0.004
      if (r.gas.visible && !reducedMotion) {
        const a = r.gas.geometry.attributes.position
        for (let i = 0; i < a.count; i++) a.setY(i, (a.getY(i) + dt * (0.18 + (i % 5) * 0.05)) % 2.7)
        a.needsUpdate = true
      }
    }
    if (fly) {
      fly.t = Math.min(1, fly.t + dt / 0.8)
      const e = 1 - Math.pow(1 - fly.t, 3)
      camera.position.lerpVectors(fly.from.pos, fly.to.pos, e)
      controls.target.lerpVectors(fly.from.target, fly.to.target, e)
      if (fly.t === 1) fly = null
    }
    controls.update()
    renderer.render(scene, camera)
    onFrame(Object.fromEntries(Object.entries(anchors).map(([d, v]) => [d, toScreen(v)])))
  }
  const play = () => {
    cancelAnimationFrame(raf)
    if (!shown || document.hidden) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }
  // Ekranda değilken çizim durur (pil ve işlemci).
  const io = new IntersectionObserver(([e]) => {
    shown = e.isIntersecting
    play()
  })
  io.observe(host)
  document.addEventListener('visibilitychange', play)
  resize()
  play()

  return {
    apply,
    openDoor,
    look: (name) => go({ dir: VIEWS[name], focus: null }),
    focus: (dev) => go({ focus: view.focus === dev ? null : dev }),
    dispose() {
      cancelAnimationFrame(raf)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', play)
      renderer.domElement.removeEventListener('wheel', preventPageZoom)
      controls.dispose()
      scene.traverse((o) => {
        o.geometry?.dispose()
        for (const m of [o.material].flat()) {
          m?.map?.dispose()
          m?.dispose()
        }
      })
      env.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
