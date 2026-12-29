import { useCallback, useEffect, useState } from 'react'
import { Eye, EyeOff } from '../icons.jsx'
import { limitToLast, onValue, orderByChild, query, ref } from 'firebase/database'
import { ACK, ACK_REASON, api, commandStatus, DEFAULT_THR, fmtTime, LEVEL, levelOf, ROLE_LABEL, ROOM_LABEL, ROOMS } from '../api.js'
import TableWrap from '../TableWrap.jsx'
import { db } from '../firebase.js'
import { centralOnline, roomLink } from '../useLive.js'

export default function Admin({ live, user, now }) {
  return (
    <div className="admin">
      <Control live={live} now={now} />
      <Thresholds live={live} />
      <Cards live={live} />
      <Users me={user} />
    </div>
  )
}

function useFlash() {
  const [msg, setMsg] = useState(null)
  const show = useCallback((text, kind = 'ok') => {
    setMsg({ text, kind })
    setTimeout(() => setMsg((m) => (m?.text === text ? null : m)), 6000)
  }, [])
  const cls = msg?.kind === 'error' ? 'error' : msg?.kind === 'warn' ? 'warn-box' : 'ok-box'
  return [msg ? <div className={cls}>{msg.text}</div> : null, show]
}

function publishedNote(r) {
  return r.published
    ? `Kaydedildi ve merkeze gönderildi (sürüm ${r.ver}).`
    : `Kaydedildi (sürüm ${r.ver}) ama broker'a gönderilemedi. EMQX ayarlarını kontrol edip "Ayarları yeniden gönder"i kullanın.`
}

function useFirebaseList(path, orderKey, limit) {
  const [rows, setRows] = useState([])
  useEffect(
    () =>
      onValue(query(ref(db, path), orderByChild(orderKey), limitToLast(limit)), (snap) => {
        const out = []
        snap.forEach((c) => {
          out.push({ id: c.key, ...c.val() })
        })
        setRows(out.reverse())
      }),
    [path, orderKey, limit]
  )
  return rows
}

// ------------------------------------------------------------------ manuel kontrol

function Control({ live, now }) {
  const cmds = useFirebaseList('commands', 'created_ms', 8)
  const [flash, show] = useFlash()

  const send = async (dev, cmd, args = {}) => {
    try {
      await api('/api/commands', { method: 'POST', body: { dev, cmd, args } })
      show('Komut gönderildi, cihazın cevabı bekleniyor…')
    } catch (e) {
      show(e.message, 'error')
    }
  }
  const republish = async () => {
    try {
      const r = await api('/api/config/republish', { method: 'POST' })
      show(r.ok ? 'Kayıtlı ayarlar broker\'a yeniden gönderildi.' : 'Bazı ayarlar gönderilemedi.', r.ok ? 'ok' : 'warn')
    } catch (e) {
      show(e.message, 'error')
    }
  }

  return (
    <section className="card">
      <h2>Manuel kontrol</h2>
      <p className="hint">
        Fan, pencere, LED, buzzer ve kapı testleri yalnızca manuel modda uygulanır. Otomatik moda dönünce oda kendi kontrol mantığına döner. Manuel mod 10 dakika sonra kendiliğinden otomatiğe döner.
        Oda tehlike durumundayken fan kapatılamaz ve pencere kapatılamaz; bu kural cihazda uygulanır.
      </p>
      {flash}
      <div className="grid two">
        {ROOMS.map((dev) => {
          const st = live.devices[dev]?.state
          const lv = levelOf(live.devices[dev], live.config[dev])
          const disabled = roomLink(live, dev, now) !== 'online'
          const manual = st?.mode === 'manual'
          return (
            <div key={dev} className="control-box">
              <div className="room-head">
                <h3>{ROOM_LABEL[dev]}</h3>
                <span className={`level-pill ${LEVEL[lv]?.cls || 'lv-none'}`}>{LEVEL[lv]?.label || '–'}</span>
              </div>
              {disabled && <div className="muted">Oda şu an bağlı değil, komut gönderilemez.</div>}
              <div className="row">
                <span className="label">Mod: {manual ? 'Manuel' : st?.mode === 'auto' ? 'Otomatik' : '–'}</span>
                <div className="seg">
                  <button className={st?.mode === 'auto' ? 'on' : ''} disabled={disabled}
                    onClick={() => send(dev, 'set_mode', { mode: 'auto' })}>Otomatik</button>
                  <button className={manual ? 'on' : ''} disabled={disabled}
                    onClick={() => send(dev, 'set_mode', { mode: 'manual' })}>Manuel</button>
                </div>
              </div>
              {dev === 'paint-01' ? (
                <div className="row">
                  <span className="label">Fan: {st?.fan ? (st.fan.on ? 'Açık' : 'Kapalı') : '–'}</span>
                  <div className="seg">
                    <button disabled={disabled || !manual} onClick={() => send(dev, 'set_fan', { on: true })}>Aç</button>
                    <button disabled={disabled || !manual} onClick={() => send(dev, 'set_fan', { on: false })}>Kapat</button>
                  </div>
                </div>
              ) : (
                <div className="row">
                  <span className="label">Pencere: {st?.window ? (st.window.moving ? (st.window.target_deg > st.window.actual_deg ? 'Açılıyor' : 'Kapanıyor') : st.window.deg > 0 ? 'Açık' : 'Kapalı') : '–'}</span>
                  <div className="seg">
                    <button disabled={disabled || !manual} onClick={() => send(dev, 'set_window', { deg: 90 })}>Aç</button>
                    <button disabled={disabled || !manual} onClick={() => send(dev, 'set_window', { deg: 0 })}>Kapat</button>
                  </div>
                </div>
              )}
              <div className="row test-controls">
                <span className="label">Test</span>
                <div className="seg">
                  <button disabled={disabled || !manual} onClick={() => send(dev, 'set_led', { on: true })}>LED aç</button>
                  <button disabled={disabled || !manual} onClick={() => send(dev, 'set_led', { on: false })}>LED kapat</button>
                  <button disabled={disabled || !manual} onClick={() => send(dev, 'set_buzzer', { on: true })}>Buzzer aç</button>
                  <button disabled={disabled || !manual} onClick={() => send(dev, 'set_buzzer', { on: false })}>Buzzer kapat</button>
                  <button disabled={disabled || !manual || !centralOnline(live, now)} onClick={() => send('central-01', 'open_door', { room: dev })}>Kapıyı aç</button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <div className="row">
        <span className="muted">Merkezden tüm durum bilgilerini yeniden iste ya da kayıtlı ayarları tekrar gönder:</span>
        <span className="inline">
          <button className="btn small" disabled={!centralOnline(live, now)} onClick={() => send('central-01', 'resync')}>
            Yeniden senkronize et
          </button>
          <button className="btn small" onClick={republish}>Ayarları yeniden gönder</button>
        </span>
      </div>
      {cmds.length > 0 && (
        <TableWrap>
          <table>
            <thead>
              <tr><th>Zaman</th><th>Cihaz</th><th>Komut</th><th>Sonuç</th></tr>
            </thead>
            <tbody>
              {cmds.map((c) => {
                const st = commandStatus(c, now)
                return (
                  <tr key={c.id}>
                    <td>{fmtTime(c.created_ms)}</td>
                    <td>{ROOM_LABEL[c.dev]}</td>
                    <td className="mono">{c.cmd} {c.args}</td>
                    <td className={st === 'ok' ? 'ok-text' : st === 'sent' ? 'muted' : 'bad-text'}>
                      {ACK[st] || st}{c.reason ? ` (${ACK_REASON[c.reason] || c.reason})` : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ eşikler

function Thresholds({ live }) {
  return (
    <section className="card">
      <h2>Gaz eşikleri</h2>
      <p className="hint">
        Değerler gaz sensörünün filtrelenmiş ADC değeri (0–4095) cinsindendir, ppm değildir. Sensör seçilip kalibre edilene
        kadar boş bırakılabilir; boşsa cihaz kendi varsayılan eşiğini kullanır. Seviyeden çıkış için değerin eşiğin %10
        altına inmesi gerekir.
      </p>
      <div className="grid two">
        {ROOMS.map((dev) => (
          <ThresholdForm key={dev} dev={dev} cfg={live.config[dev]} />
        ))}
      </div>
    </section>
  )
}

function ThresholdForm({ dev, cfg }) {
  const [form, setForm] = useState({ warn: '', danger: '', telemetry_s: 2, hum_warn: 60, hum_close: 52, hum_danger: 80 })
  const [flash, show] = useFlash()
  const ver = cfg?.ver

  useEffect(() => {
    setForm({ warn: cfg?.warn ?? '', danger: cfg?.danger ?? '', telemetry_s: cfg?.telemetry_s ?? 2,
      hum_warn: cfg?.hum_warn ?? 60, hum_close: cfg?.hum_close ?? 52, hum_danger: cfg?.hum_danger ?? 80 })
  }, [ver]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault()
    const num = (v) => (v === '' ? null : Number(v))
    try {
      const r = await api(`/api/config/${dev}`, {
        method: 'PUT',
        body: { warn: num(form.warn), danger: num(form.danger), telemetry_s: Number(form.telemetry_s),
          hum_warn: Number(form.hum_warn), hum_close: Number(form.hum_close), hum_danger: Number(form.hum_danger) },
      })
      show(publishedNote(r), r.published ? 'ok' : 'warn')
    } catch (err) {
      show(err.message, 'error')
    }
  }

  return (
    <form className="control-box" onSubmit={save}>
      <h3>{ROOM_LABEL[dev]}</h3>
      <div className="form-row">
        <label>
          Uyarı
          <input type="number" min="0" max="4095" value={form.warn} placeholder={`varsayılan ${DEFAULT_THR.warn}`}
            onChange={(e) => setForm({ ...form, warn: e.target.value })} />
        </label>
        <label>
          Tehlike
          <input type="number" min="0" max="4095" value={form.danger} placeholder={`varsayılan ${DEFAULT_THR.danger}`}
            onChange={(e) => setForm({ ...form, danger: e.target.value })} />
        </label>
        <label>
          Ölçüm aralığı (sn)
          <input type="number" min="1" max="60" value={form.telemetry_s}
            onChange={(e) => setForm({ ...form, telemetry_s: e.target.value })} />
        </label>
        {['hum_close', 'hum_warn', 'hum_danger'].map((field) => (
          <label key={field}>{({ hum_close: 'Nem kapama %', hum_warn: 'Nem uyarı %', hum_danger: 'Nem tehlike %' })[field]}
            <input type="number" min="0" max="100" value={form[field]}
              onChange={(e) => setForm({ ...form, [field]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="row">
        <span className="muted">
          {ver ? (
            <>Sürüm {ver} · {cfg.applied_ms ? <span className="ok-text">cihaz uyguladı</span> : <span className="warn-text">cihazın onayı bekleniyor</span>}</>
          ) : (
            'Henüz ayar gönderilmedi'
          )}
        </span>
        <button className="btn primary small">Kaydet ve gönder</button>
      </div>
      {flash}
    </form>
  )
}

// ------------------------------------------------------------------ kartlar

function Cards({ live }) {
  const [cards, setCards] = useState({})
  const [form, setForm] = useState({ uid: '', name: '', rooms: [] })
  const [flash, show] = useFlash()
  const cfg = live.config['central-01']

  useEffect(() => onValue(ref(db, 'cards'), (s) => setCards(s.val() || {})), [])

  const run = async (fn) => {
    try {
      const r = await fn()
      show(publishedNote(r), r.published ? 'ok' : 'warn')
      return true
    } catch (e) {
      show(e.message, 'error')
      return false
    }
  }

  const add = async (e) => {
    e.preventDefault()
    const ok = await run(() => api('/api/cards', { method: 'POST', body: { ...form, uid: form.uid.trim() } }))
    if (ok) setForm({ uid: '', name: '', rooms: [] })
  }
  const toggle = (list, r) => (list.includes(r) ? list.filter((x) => x !== r) : [...list, r])
  const rows = Object.entries(cards)
    .map(([uid, c]) => ({ uid, ...c, roomList: Object.keys(c.rooms || {}).filter((r) => c.rooms[r]), active: c.active !== false }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'))

  return (
    <section className="card">
      <h2>Kartlar ve oda yetkileri</h2>
      <p className="hint">
        Kart listesi merkeze gönderilir ve merkezin hafızasına kaydedilir; internet yokken giriş kararları bu listeyle verilir.
        UID, kart okutulduğunda RFID kayıtlarında görünür (ör. 04A1B2C3).
      </p>
      {cfg?.ver && (
        <div className="row">
          <span className="muted">
            Liste sürümü {cfg.ver} ·{' '}
            {cfg.applied_ms ? <span className="ok-text">merkez uyguladı</span> : <span className="warn-text">merkezin onayı bekleniyor</span>}
          </span>
          <span className="muted">
            Boyut {cfg.size} / {cfg.max_bytes} bayt
            <span className="meter"><span style={{ width: `${Math.min(100, (cfg.size / cfg.max_bytes) * 100)}%` }} /></span>
          </span>
        </div>
      )}
      {flash}
      <form className="form-row add-card" onSubmit={add}>
        <label>
          Kart UID
          <input value={form.uid} placeholder="04A1B2C3" pattern="[0-9A-Fa-f]{8,20}" title="8–20 hex karakter"
            onChange={(e) => setForm({ ...form, uid: e.target.value })} />
        </label>
        <label>
          İsim
          <input value={form.name} maxLength={24} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <div className="checks">
          {ROOMS.map((r) => (
            <label key={r} className="check">
              <input type="checkbox" checked={form.rooms.includes(r)}
                onChange={() => setForm({ ...form, rooms: toggle(form.rooms, r) })} />
              {ROOM_LABEL[r]}
            </label>
          ))}
        </div>
        <button className="btn primary small" disabled={!form.uid || !form.name}>Kart ekle</button>
      </form>

      {rows.length === 0 ? (
        <div className="muted pad">Kayıtlı kart yok</div>
      ) : (
        <TableWrap>
          <table>
            <thead>
              <tr><th>İsim</th><th>UID</th>{ROOMS.map((r) => <th key={r}>{ROOM_LABEL[r]}</th>)}<th>Aktif</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.uid} className={c.active ? '' : 'dim'}>
                  <td>{c.name}</td>
                  <td className="mono">{c.uid}</td>
                  {ROOMS.map((r) => (
                    <td key={r}>
                      <input type="checkbox" checked={c.roomList.includes(r)} aria-label={`${c.name} ${ROOM_LABEL[r]}`}
                        onChange={() => run(() => api(`/api/cards/${c.uid}`, { method: 'PUT', body: { rooms: toggle(c.roomList, r) } }))} />
                    </td>
                  ))}
                  <td>
                    <input type="checkbox" checked={c.active} aria-label={`${c.name} aktif`}
                      onChange={() => run(() => api(`/api/cards/${c.uid}`, { method: 'PUT', body: { active: !c.active } }))} />
                  </td>
                  <td>
                    <button className="btn ghost small danger-text"
                      onClick={() => window.confirm(`${c.name} kartı silinsin mi?`) &&
                        run(() => api(`/api/cards/${c.uid}`, { method: 'DELETE' }))}>Sil</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ kullanıcılar

function Users({ me }) {
  const [users, setUsers] = useState([])
  const [form, setForm] = useState({ email: '', password: '', role: 'painter' })
  const [showPw, setShowPw] = useState(false)
  const [flash, show] = useFlash()

  const load = useCallback(() => api('/api/users').then(setUsers).catch((e) => show(e.message, 'error')), [show])
  useEffect(() => {
    load()
  }, [load])

  const add = async (e) => {
    e.preventDefault()
    try {
      await api('/api/users', { method: 'POST', body: { ...form, password: form.password || null } })
      show(`${form.email} kaydedildi.`)
      setForm({ email: '', password: '', role: 'painter' })
      load()
    } catch (err) {
      show(err.message, 'error')
    }
  }

  const setRole = async (u, role) => {
    try {
      await api('/api/users', { method: 'POST', body: { email: u.email, role } })
      show(`${u.email} artık ${ROLE_LABEL[role]}.`)
    } catch (err) {
      show(err.message, 'error')
    }
    load()
  }

  return (
    <section className="card">
      <h2>Panel kullanıcıları</h2>
      <p className="hint">
        Boyacı yalnızca boya odasını ve fanı, kaynakçı yalnızca kaynak odasını ve pencereyi görür. Yönetici hepsini görür ve
        ayarları değiştirir. Var olan bir e-posta girilirse rolü güncellenir (parola girilirse o da değişir).
      </p>
      {flash}
      <form className="form-row" onSubmit={add}>
        <label>
          E-posta
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label>
          Parola (en az 8)
          <span className="pw-field">
            <input type={showPw ? 'text' : 'password'} value={form.password} autoComplete="new-password"
              onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)}
              title={showPw ? 'Parolayı gizle' : 'Parolayı göster'} aria-label={showPw ? 'Parolayı gizle' : 'Parolayı göster'}>
              {showPw ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        <label>
          Rol
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="painter">Boyacı</option>
            <option value="welder">Kaynakçı</option>
            <option value="admin">Yönetici</option>
          </select>
        </label>
        <button className="btn primary small" disabled={!form.email || (form.password && form.password.length < 8)}>
          Kaydet
        </button>
      </form>
      <ul className="list">
        {users.map((u) => (
          <li key={u.uid} className="row">
            <span className="grow">{u.email || u.uid}{u.uid === me.uid && <span className="muted"> · yönetici (siz)</span>}</span>
            {u.uid !== me.uid && (
              <span className="user-actions">
              <select value={ROLE_LABEL[u.role] ? u.role : ''} disabled={!u.email} aria-label={`${u.email} rolü`}
                onChange={(e) => setRole(u, e.target.value)}>
                {!ROLE_LABEL[u.role] && <option value="" disabled>Görev seçin</option>}
                <option value="painter">Boyacı</option>
                <option value="welder">Kaynakçı</option>
                <option value="admin">Yönetici</option>
              </select>
              <button className="btn ghost small danger-text"
                onClick={() => window.confirm(`${u.email} silinsin mi?`) &&
                  api(`/api/users/${u.uid}`, { method: 'DELETE' }).then(load).catch((e) => show(e.message, 'error'))}>
                Sil
              </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
