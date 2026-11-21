// Geçmiş sorguları: doğrudan Firebase Realtime Database'den.
import { endAt, get, limitToLast, orderByChild, orderByKey, query, ref, startAt } from 'firebase/database'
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
  return {
    resolution: '1min',
    rows: list(snap).map((r) => ({
      ts: r.ts, filt: avg(r, 'filt'), max_filt: r.max_filt ?? null, raw: avg(r, 'raw'),
      temp_c: avg(r, 'temp_c'), rh: avg(r, 'rh'),
    })),
  }
}

async function byTs(path, from, to) {
  const snap = await get(query(ref(db, path), orderByChild('ts'), startAt(from), endAt(to)))
  return list(snap).reverse()
}

export const events = async (from, to, types) =>
  (await byTs('events', from, to))
    .filter((e) => !types || types.includes(e.type))
    .map((e) => ({ ...e, data: e.data || {} }))   // Firebase boş nesneleri saklamaz
export const actuators = (from, to) => byTs('actuator_log', from, to)
export const access = (from, to) => byTs('access_log', from, to)

export async function presence(limit = 300) {
  const snap = await get(query(ref(db, 'presence'), orderByChild('in_ts'), limitToLast(limit)))
  return list(snap).sort((a, b) => (b.out_ts || b.in_ts || b.closed_ms || 0) - (a.out_ts || a.in_ts || a.closed_ms || 0))
}

export async function commands(limit = 200) {
  const snap = await get(query(ref(db, 'commands'), orderByChild('created_ms'), limitToLast(limit)))
  return list(snap).reverse()
}
