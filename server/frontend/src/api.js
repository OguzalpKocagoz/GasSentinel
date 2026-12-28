import { auth } from './firebase.js'

/** Backend (Vercel /api) çağrısı. Firebase oturum token'ı eklenir. */
export async function api(path, { method = 'GET', body } = {}) {
  const token = await auth?.currentUser?.getIdToken()
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const d = data?.detail
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? 'Girilen değerler geçersiz' : `Hata (${res.status})`
    const err = new Error(msg)
    err.status = res.status
    throw err
  }
  return data
}

// ---- etiketler ----
export const ROOMS = ['paint-01', 'weld-01']
export const ROOM_LABEL = { 'paint-01': 'Boya odası', 'weld-01': 'Kaynak odası', 'central-01': 'Merkez' }

export const ROLE_LABEL = { admin: 'yönetici', painter: 'boyacı', welder: 'kaynakçı' }

/** Hesabın görebildiği odalar. Asıl kısıt database.rules.json'da; burası ekranı ona göre kurar. */
export const roomsOf = (role) => ({ admin: ROOMS, painter: ['paint-01'], welder: ['weld-01'] })[role] || []

export const LEVEL = {
  warmup: { label: 'Isınıyor', cls: 'lv-warmup' },
  normal: { label: 'Normal', cls: 'lv-normal' },
  warn: { label: 'Uyarı', cls: 'lv-warn' },
  danger: { label: 'TEHLİKE', cls: 'lv-danger' },
  fault: { label: 'Sensör arızası', cls: 'lv-fault' },
}

/** Yönetimden eşik girilmemişse kullanılan varsayılanlar; backend/app/ingest.py DEFAULT_THR ile aynı olmalı. */
export const DEFAULT_THR = { warn: 1500, danger: 2500 }

export function thresholds(cfg) {
  return { warn: cfg?.warn ?? DEFAULT_THR.warn, danger: cfg?.danger ?? DEFAULT_THR.danger }
}

/** Seviye: cihaz gönderiyorsa onunki; göndermiyorsa sunucunun hesapladığı (ingest.py, alarm geçmişiyle aynı);
 *  o da yoksa son gaz değeri eşiklerle karşılaştırılır. */
export function levelOf(device, cfg) {
  const sent = device?.state?.level || device?.telemetry?.level || device?.alarm?.level
  if (sent) return sent
  const v = device?.telemetry?.filt
  if (v == null) return null
  const t = thresholds(cfg)
  return v >= t.danger ? 'danger' : v >= t.warn ? 'warn' : 'normal'
}

export const REASON = {
  ok: 'İzin verildi',
  unknown_card: 'Tanınmayan kart',
  no_permission: 'Yetki yok',
  room_alarm: 'Odada alarm',
  room_offline: 'Odaya ulaşılamıyor',
  button_timeout: 'Oda seçilmedi',
  capacity_full: 'Oda kapasitesi dolu',
}

export const ACK = {
  sent: 'Bekliyor', ok: 'Uygulandı', rejected: 'Reddedildi', expired: 'Süresi geçti', timeout: 'Cevap yok',
}
export const ACK_REASON = {
  auto_mode: 'oda auto modda', danger_lock: 'tehlike kilidi', no_clock: 'cihaz saati yok',
  bad_args: 'parametre hatalı', unknown_cmd: 'bilinmeyen komut', room_offline: 'odaya ulaşılamıyor',
  publish_failed: "broker'a iletilemedi",
}

export const CAUSE = { auto: 'otomatik', cmd: 'komut', danger_lock: 'tehlike kilidi', manual_timeout: 'manuel süre doldu' }

/** Komutun görünen durumu: cevap gelmeden süresi geçtiyse "Cevap yok". */
export function commandStatus(c, now = Date.now()) {
  if (c.status === 'sent' && c.exp_ms && now > c.exp_ms + 15000) return 'timeout'
  return c.status
}

export function fmtTime(ts, withDate = false) {
  if (!ts) return '–'
  const d = new Date(ts)
  const sameDay = new Date().toDateString() === d.toDateString()
  return d.toLocaleString('tr-TR', {
    ...(withDate || !sameDay ? { day: '2-digit', month: '2-digit' } : {}),
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

export function fmtAgo(ts, now = Date.now()) {
  if (!ts) return 'hiç'
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return `${s} sn önce`
  if (s < 3600) return `${Math.round(s / 60)} dk önce`
  if (s < 86400) return `${Math.round(s / 3600)} sa önce`
  return `${Math.round(s / 86400)} gün önce`
}

export function fmtDuration(ms) {
  if (ms == null) return '–'
  const m = Math.round(ms / 60000)
  if (m < 60) return `${m} dk`
  return `${Math.floor(m / 60)} sa ${m % 60} dk`
}

/** İçeride geçen süre: bir dakikanın altı "1 dakikadan az". */
export function fmtInside(ms) {
  return ms < 60000 ? '1 dakikadan az' : fmtDuration(Math.floor(ms / 60000) * 60000)
}

export function personName(p) {
  return p.card_name || p.uid
}
