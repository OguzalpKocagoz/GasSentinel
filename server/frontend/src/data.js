// Geçmiş sorguları: doğrudan Firebase Realtime Database'den.
import { endAt, equalTo, get, limitToLast, onValue, orderByChild, orderByKey, query, ref, startAt } from 'firebase/database'
import { db } from './firebase.js'

const RAW_MAX_RANGE_MS = 6 * 3600_000
const key = (ts) => String(Math.max(0, Math.floor(ts))).padStart(13, '0')

const list = (snap) => {
  const out = []
  snap.forEach((c) => {
    out.push({ id: c.key, ...c.val() })
  })
  return out
}

const avg = (r, name) => (r[`n_${name}`] ? r[`sum_${name}`] / r[`n_${name}`] : null)

/** 6 saate kadar ham ölçüm, daha uzun aralıkta dakikalık ortalama. */
export async function readings(dev, from, to) {
  if (to - from <= RAW_MAX_RANGE_MS) {
    const snap = await get(query(ref(db, `readings/${dev}`), orderByKey(), startAt(key(from)), endAt(`${key(to)}~`)))
    return { resolution: 'raw', rows: list(snap) }
  }
  const snap = await get(query(ref(db, `readings_1min/${dev}`), orderByKey(), startAt(key(from)), endAt(key(to))))
  const baseRows = list(snap)
  let events = []
  try {
    const eventSnap = await get(query(ref(db, 'actuator_log'), orderByChild('ts'), limitToLast(1000)))
    events = list(eventSnap).filter((event) => event.dev === dev)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
  } catch (_) {
    events = []
  }
  const rows = baseRows.map((r) => {
    let actuatorOn = typeof r.actuator_on === 'boolean' ? r.actuator_on : null
    if (actuatorOn == null) {
      let last = null
      for (const event of events) {
        if ((event.ts || 0) <= (r.ts || 0)) last = event
        else break
      }
      if (last) actuatorOn = dev === 'paint-01' ? !!last.value : Number(last.value) > 0
    }
    return {
      ts: r.ts, filt: avg(r, 'filt'), max_filt: r.max_filt ?? null, raw: avg(r, 'raw'),
      temp_c: avg(r, 'temp_c'), rh: avg(r, 'rh'),
      level: r.level ?? null,
      diag: typeof actuatorOn === 'boolean' ? { actuator_on: actuatorOn } : null,
    }
  })
  return { resolution: '1min', rows }
}

/** room verilirse (personel) yalnızca o odanın son 1000 kaydı istenir; kurallar başka sorguya izin vermez. */
const ofRoom = async (path, field, room) =>
  list(await get(query(ref(db, path), orderByChild(field), equalTo(room), limitToLast(1000))))

async function byTs(path, from, to, field, room) {
  if (room)
    return (await ofRoom(path, field, room)).filter((r) => r.ts >= from && r.ts <= to).sort((a, b) => b.ts - a.ts)
  const snap = await get(query(ref(db, path), orderByChild('ts'), startAt(from), endAt(to)))
  return list(snap).reverse()
}

export const events = async (from, to, types, room) =>
  (await byTs('events', from, to, 'dev', room))
    .filter((e) => !types || types.includes(e.type))
    .map((e) => ({ ...e, data: e.data || {} }))   // Firebase boş nesneleri saklamaz
export const actuators = (from, to, room) => byTs('actuator_log', from, to, 'dev', room)
export const access = (from, to, room) => byTs('access_log', from, to, 'room', room)

const presenceQuery = (limit, room) =>
  room
    ? query(ref(db, 'presence'), orderByChild('room'), equalTo(room), limitToLast(1000))
    : query(ref(db, 'presence'), orderByChild('in_ts'), limitToLast(limit))

/** İçeridekiler en üstte, sonra yeniden eskiye. */
function sortPresence(rows, limit) {
  const last = (p) => p.in_ts || p.out_ts || p.closed_ms || 0
  return rows
    .sort((a, b) => (b.status === 'open') - (a.status === 'open') || last(b) - last(a))
    .slice(0, limit)
}

/** Giriş-çıkış oturumları. */
export async function presence(limit, room) {
  return sortPresence(list(await get(presenceQuery(limit, room))), limit)
}

/** Geçmiş tablolarının canlı hali: yeni kayıt gelince cb yeniden çağrılır. Dönen fonksiyon dinlemeyi bırakır.
 *  Bitiş zamanı yoktur; aralığın başından bu ana kadar olan her kayıt gelir. */
function watchByTs(path, from, field, room, cb, onError) {
  if (room)
    return onValue(query(ref(db, path), orderByChild(field), equalTo(room), limitToLast(1000)),
      (s) => cb(list(s).filter((r) => r.ts >= from).sort((a, b) => b.ts - a.ts)), onError)
  return onValue(query(ref(db, path), orderByChild('ts'), startAt(from)), (s) => cb(list(s).reverse()), onError)
}

function watchAllByTs(path, field, room, limit, cb, onError) {
  if (room)
    return onValue(query(ref(db, path), orderByChild(field), equalTo(room), limitToLast(limit)),
      (s) => cb(list(s).sort((a, b) => (b.ts || 0) - (a.ts || 0))), onError)
  return onValue(query(ref(db, path), orderByChild('ts'), limitToLast(limit)),
    (s) => cb(list(s).sort((a, b) => (b.ts || 0) - (a.ts || 0))), onError)
}

export const watch = {
  events: (from, types, room, cb, onError) =>
    watchAllByTs('events', 'dev', room, 500, (rows) =>
      cb(rows.filter((e) => !types || types.includes(e.type)).map((e) => ({ ...e, data: e.data || {} }))), onError),
  actuators: (from, room, cb, onError) => watchAllByTs('actuator_log', 'dev', room, 500, cb, onError),
  access: (from, room, cb, onError) => watchAllByTs('access_log', 'room', room, 500, cb, onError),
  presence: (limit, room, cb, onError) => onValue(presenceQuery(limit, room), (s) => cb(sortPresence(list(s), limit)), onError),
  commands: (limit, cb, onError) =>
    onValue(query(ref(db, 'commands'), orderByChild('created_ms'), limitToLast(limit)), (s) => cb(list(s).reverse()), onError),
}

export async function personnelExposure(from, to, room) {
  const sessions = (await presence(500, room)).filter((p) => p.in_ts && p.in_ts <= to && (!p.out_ts || p.out_ts >= from))
  const rooms = [...new Set(sessions.map((p) => p.room))]
  const readingsByRoom = Object.fromEntries(await Promise.all(rooms.map(async (dev) => [dev, (await readings(dev, from, to)).rows])))
  return sessions.map((p) => {
    const start = Math.max(from, p.in_ts)
    const end = Math.min(to, p.out_ts || Date.now())
    const rows = (readingsByRoom[p.room] || []).filter((r) => r.ts >= start && r.ts <= end)
    const values = (name) => rows.map((r) => Number(r[name])).filter(Number.isFinite)
    const avgOf = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
    const gas = values('filt')
    const temp = values('temp_c')
    const rh = values('rh')
    const timeWeighted = (name) => {
      const points = rows.filter((r) => Number.isFinite(Number(r[name]))).sort((a, b) => a.ts - b.ts)
      if (!points.length) return null
      let weighted = 0
      let total = 0
      points.forEach((r, i) => {
        const next = points[i + 1]?.ts || end
        const weight = Math.max(1, Math.min(60000, next - r.ts))
        weighted += Number(r[name]) * weight
        total += weight
      })
      return total ? weighted / total : null
    }
    return {
      ...p,
      duration_ms: Math.max(0, end - start),
      samples: rows.length,
      gas_avg: avgOf(gas), gas_max: gas.length ? Math.max(...gas) : null,
      temp_avg: avgOf(temp), temp_max: temp.length ? Math.max(...temp) : null,
      rh_avg: avgOf(rh), rh_max: rh.length ? Math.max(...rh) : null,
      gas_twa: timeWeighted('filt'), temp_twa: timeWeighted('temp_c'), rh_twa: timeWeighted('rh'),
    }
  }).sort((a, b) => (b.in_ts || 0) - (a.in_ts || 0))
}

export async function commands(limit = 200) {
  const snap = await get(query(ref(db, 'commands'), orderByChild('created_ms'), limitToLast(limit)))
  return list(snap).reverse()
}

export async function allReadings(dev) {
  const snap = await get(query(ref(db, `readings/${dev}`), orderByKey(), limitToLast(500)))
  const baseRows = list(snap)
  let events = []
  try {
    const eventSnap = await get(query(ref(db, 'actuator_log'), orderByChild('ts'), limitToLast(1000)))
    events = list(eventSnap).filter((event) => event.dev === dev)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
  } catch (_) {
    events = []
  }
  return {
    resolution: 'raw',
    rows: baseRows.map((row) => {
      let actuatorOn = row.diag?.actuator_on
      if (typeof actuatorOn !== 'boolean') {
        let last = null
        for (const event of events) {
          if ((event.ts || 0) <= (row.ts || 0)) last = event
          else break
        }
        if (last) actuatorOn = dev === 'paint-01' ? !!last.value : Number(last.value) > 0
      }
      return {
        ...row,
        diag: typeof actuatorOn === 'boolean' ? { ...(row.diag || {}), actuator_on: actuatorOn } : row.diag,
      }
    }),
  }
}
