import { useEffect, useState } from 'react'
import { LEVEL, levelOf, personName, ROOM_LABEL } from './api.js'
import { Bell, BellOff } from './icons.jsx'
import { inside, roomLink } from './useLive.js'

const ALARM = ['danger', 'warn', 'fault']
const BEEP_EVERY_MS = 1500

let ctx = null
const audio = () => {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!ctx && AC) ctx = new AC()
  return ctx
}

/** İki tonlu kısa uyarı sesi (dosya gerektirmez). */
function beep() {
  const c = audio()
  if (c?.state !== 'running') return
  ;[880, 660].forEach((freq, i) => {
    const at = c.currentTime + i * 0.22
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'square'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2)
    osc.connect(gain).connect(c.destination)
    osc.start(at)
    osc.stop(at + 0.21)
  })
}

/** Tehlikedeki odalar için sesli uyarı. Yalnızca canlı veri gelen odalarda çalar (ESP kapalıyken eski değer çalmaz).
 *  "Sustur" o odanın bu alarmı içindir; oda tehlikeden çıkıp yeniden girerse ses tekrar çalar. */
export function useAlarm(live, rooms, now) {
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem('fab.muted') === '1'
    } catch {
      return false
    }
  })
  const [silenced, setSilenced] = useState([])
  const [blocked, setBlocked] = useState(true) // tarayıcı, sayfaya bir kez dokunulmadan ses çaldırmaz

  const dangerKey = rooms
    .filter((d) => levelOf(live.devices[d], live.config[d]) === 'danger' && roomLink(live, d, now) === 'online')
    .join(',')
  const danger = dangerKey ? dangerKey.split(',') : []
  const ringing = !muted && danger.some((d) => !silenced.includes(d))

  useEffect(() => {
    const c = audio()
    if (!c) return
    const sync = () => setBlocked(c.state !== 'running')
    const unlock = () => c.resume().then(sync, () => {})
    sync()
    c.addEventListener('statechange', sync)
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    unlock()
    return () => {
      c.removeEventListener('statechange', sync)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    setSilenced((s) => s.filter((d) => dangerKey.split(',').includes(d)))
    if (!dangerKey) return
    const title = document.title
    document.title = `TEHLİKE: ${dangerKey.split(',').map((d) => ROOM_LABEL[d]).join(', ')}`
    return () => {
      document.title = title
    }
  }, [dangerKey])

  useEffect(() => {
    if (!ringing || blocked) return
    beep()
    const t = setInterval(beep, BEEP_EVERY_MS)
    return () => clearInterval(t)
  }, [ringing, blocked])

  const toggleMuted = () => {
    const next = !muted
    setMuted(next)
    if (!next) audio()?.resume().then(beep, () => {}) // açınca bir kez çalar: ses düzeyi denenebilsin
    try {
      localStorage.setItem('fab.muted', next ? '1' : '0')
    } catch {
      /* depolama kapalı olabilir */
    }
  }
  return { ringing, blocked, muted, toggleMuted, silence: () => setSilenced(danger) }
}

export function SoundToggle({ alarm }) {
  const label = alarm.muted ? 'Alarm sesi kapalı, açmak için basın' : 'Alarm sesi açık, kapatmak için basın'
  return (
    <button type="button" className="btn ghost small icon-btn" onClick={alarm.toggleMuted} title={label} aria-label={label}>
      {alarm.muted ? <BellOff /> : <Bell />}
    </button>
  )
}

/** Her sekmede en üstte görünen uyarı / tehlike şeridi. */
export function AlarmBanner({ live, rooms, now, alarm }) {
  const alarming = rooms
    .map((d) => ({ d, level: levelOf(live.devices[d], live.config[d]) }))
    .filter((x) => ALARM.includes(x.level))
  if (!alarming.length) return null
  return (
    <section className={`alarm-banner ${alarming.some((x) => x.level === 'danger') ? 'danger' : 'warn'}`} role="alert">
      <div className="grow">
        {alarming.map(({ d, level }) => {
          const people = inside(live, d, now)
          return (
            <div key={d} className="alarm-row">
              <strong>
                {ROOM_LABEL[d]}: {LEVEL[level]?.label}
              </strong>
              <span>{people.length ? `Şu an içeride: ${people.map(personName).join(', ')}` : 'Odada kayıtlı kimse yok'}</span>
            </div>
          )
        })}
      </div>
      {alarm.ringing &&
        (alarm.blocked ? (
          <button key="ac" className="btn small">Sesi aç</button> /* sayfaya her dokunuş sesi açar */
        ) : (
          <button key="sustur" className="btn small" onClick={alarm.silence}>
            Sustur
          </button>
        ))}
    </section>
  )
}
