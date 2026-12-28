import { useEffect, useState } from 'react'
import { equalTo, limitToLast, onValue, orderByChild, orderByKey, query, ref } from 'firebase/database'
import { db } from './firebase.js'
import { roomsOf } from './api.js'

const CENTRAL_SILENCE_MS = 90_000   // kısa merkez bağlantı kesintilerinde anlık çevrim dışı titremesini azaltır
const ROOM_SILENCE_MS = 120_000      // oda HTTP yanıtında gecikme olursa anlık on-off-on-off göstermeyi önler
export const PRESENCE_STALE_MS = 8 * 3600_000

const entries = (snap) => {
  const out = []
  snap.forEach((c) => {
    out.push({ id: c.key, ...c.val() })
  })
  return out
}

export function useNow(ms = 5000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Firebase'den canlı veri: cihazlar, odadakiler, son RFID, son olaylar, son ölçümler, ayarlar.
 *  Personel yalnızca kendi odasını (ve merkezin bağlantı durumunu) dinler; kurallar fazlasına izin vermez. */
export function useLive(role) {
  const [live, setLive] = useState({
    loaded: false, connected: false, devices: {}, presence: [], access: [], events: [], spark: {}, config: {},
  })

  useEffect(() => {
    const set = (k) => (v) => setLive((s) => ({ ...s, [k]: v, loaded: true }))
    const rooms = roomsOf(role)
    const byTime = (s) => entries(s).sort((a, b) => (b.ts || 0) - (a.ts || 0))
    // Tek oda: "devices/paint-01" gibi alt düğümler ayrı ayrı dinlenip aynı nesnede toplanır.
    const child = (node, dev) =>
      onValue(ref(db, `${node}/${dev}`), (s) =>
        setLive((st) => ({ ...st, [node]: { ...st[node], [dev]: s.val() || undefined }, loaded: true }))
      )
    const room = rooms[0]
    const scoped =
      role === 'admin'
        ? [
            onValue(ref(db, 'devices'), (s) => set('devices')(s.val() || {})),
            onValue(ref(db, 'config'), (s) => set('config')(s.val() || {})),
            onValue(query(ref(db, 'presence'), orderByChild('status'), equalTo('open')), (s) => set('presence')(entries(s))),
            onValue(query(ref(db, 'access_log'), orderByChild('ts'), limitToLast(20)), (s) => set('access')(byTime(s))),
            onValue(query(ref(db, 'events'), orderByChild('ts'), limitToLast(100)), (s) => set('events')(byTime(s))),
          ]
        : [
            child('devices', 'central-01'),
            child('devices', room),
            child('config', room),
            onValue(query(ref(db, 'presence'), orderByChild('room'), equalTo(room), limitToLast(200)), (s) =>
              set('presence')(entries(s).filter((p) => p.status === 'open'))
            ),
            onValue(query(ref(db, 'access_log'), orderByChild('room'), equalTo(room), limitToLast(20)), (s) =>
              set('access')(byTime(s))
            ),
            onValue(query(ref(db, 'events'), orderByChild('dev'), equalTo(room), limitToLast(100)), (s) =>
              set('events')(byTime(s))
            ),
          ]
    const subs = [
      onValue(ref(db, '.info/connected'), (s) => set('connected')(!!s.val())),
      ...scoped,
      ...rooms.map((dev) =>
        onValue(query(ref(db, `readings/${dev}`), orderByKey(), limitToLast(300)), (s) =>
          setLive((st) => ({ ...st, spark: { ...st.spark, [dev]: entries(s) } }))
        )
      ),
    ]
    return () => subs.forEach((unsub) => unsub())
  }, [role])

  return live
}

/** Merkez çevrim içi mi: son bağlantı mesajı + son veri zamanı birlikte değerlendirilir.
 *  LWT gelmişse ya da 90 sn'dir veri yoksa çevrim dışı; LWT'den sonra veri gelmeye başladıysa çevrim içi. */
export function centralOnline(live, now = Date.now()) {
  const c = live.devices?.['central-01']
  if (!c) return false
  const last = c.last_seen_ms || 0
  const link = c.link || {}
  return now - last < CENTRAL_SILENCE_MS && (link.online === true || last > (link.ord || 0))
}

/** Bir oda için bağlantı zinciri: panel ↔ Firebase, merkez, oda. */
export function roomLink(live, dev, now = Date.now()) {
  if (!live.connected || !centralOnline(live, now)) return 'unknown'
  const d = live.devices?.[dev]
  // Firmware oda durumu (status) göndermeyebilir: son 2 dakikada ölçüm geldiyse oda bağlıdır.
  return now - (d?.last_seen_ms || 0) < ROOM_SILENCE_MS ? 'online' : 'offline'
}

/** Odada olduğunu bildirenler (8 saatten eski açık oturumlar sayılmaz). */
export function inside(live, dev, now = Date.now()) {
  return live.presence.filter((p) => p.room === dev && p.in_ts && now - p.in_ts < PRESENCE_STALE_MS)
}
