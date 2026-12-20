import { useEffect, useRef, useState } from 'react'
import { LEVEL, levelOf, ROOM_LABEL } from '../api.js'
import { centralOnline, inside, roomLink } from '../useLive.js'
import { createFactory } from './factory.js'

/** Maketin canlı 3D görünümü. WebGL yoksa onFail çağrılır (Dashboard düz plana döner). */
export default function Factory3D({ live, now, rooms, onFail }) {
  const host = useRef(null)
  const tags = useRef({})
  const api = useRef(null)
  const lastDoor = useRef(undefined)
  const [view, setView] = useState('corner')
  const roomKey = rooms.join(',')

  useEffect(() => {
    try {
      api.current = createFactory(host.current, {
        rooms: roomKey.split(','),
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        onFrame: (points) => {
          for (const [dev, [x, y]] of Object.entries(points)) {
            const el = tags.current[dev]
            if (!el) continue
            // Etiket kenardan taşmasın.
            const half = el.offsetWidth / 2 + 4
            const cx = Math.max(half, Math.min(host.current.clientWidth - half, x))
            el.style.transform = `translate(${cx}px, ${Math.max(el.offsetHeight + 4, y)}px) translate(-50%, -100%)`
            el.style.visibility = 'visible'
          }
        },
      })
    } catch (e) {
      console.warn('3D görünüm açılamadı:', e)
      onFail()
      return
    }
    return () => {
      api.current.dispose()
      api.current = null
    }
  }, [roomKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const info = rooms.map((dev) => {
    const d = live.devices[dev]
    const paint = dev === 'paint-01'
    const part = paint ? d?.state?.fan : d?.state?.window
    const on = paint ? !!d?.state?.fan?.on : (d?.state?.window?.deg || 0) > 0
    return {
      dev,
      level: levelOf(d, live.config[dev]),
      online: roomLink(live, dev, now) === 'online',
      gas: d?.telemetry?.filt,
      people: inside(live, dev, now).length,
      fan: paint && on,
      deg: paint ? 0 : d?.state?.window?.deg || 0,
      act: `${paint ? 'Fan' : 'Pencere'} ${part ? (on ? 'açık' : 'kapalı') : '–'}`,
    }
  })
  const infoKey = JSON.stringify(info)

  useEffect(() => {
    JSON.parse(infoKey).forEach((i) => api.current?.apply(i.dev, i))
  }, [infoKey, roomKey])

  // Yeni bir geçiş kaydı gelince o odanın kapısı birkaç saniye açılır (sayfa açılırken eski kayıtlar için değil).
  const door = live.access.find((a) => a.granted && rooms.includes(a.room))
  useEffect(() => {
    if (lastDoor.current !== undefined && door && door.id !== lastDoor.current) api.current?.openDoor(door.room)
    lastDoor.current = door?.id ?? null
  }, [door?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const look = (v) => {
    setView(v)
    api.current?.look(v)
  }
  const cOnline = centralOnline(live, now)
  return (
    <section className={`scene ${rooms.length === 1 ? 'one' : ''}`} aria-label="Tesisin 3D modeli">
      <div className="scene-host" ref={host} />
      {info.map((i) => {
        const lv = LEVEL[i.level] || { label: 'Veri yok', cls: 'lv-none' }
        return (
          <button key={i.dev} type="button" ref={(el) => (tags.current[i.dev] = el)} className={`tag3d ${lv.cls} ${i.online ? '' : 'stale'}`}
            onClick={() => api.current?.focus(i.dev)} title="Odaya yaklaş / uzaklaş">
            <b>{ROOM_LABEL[i.dev]}</b>
            <span className={`level-pill ${lv.cls}`}>{lv.label}</span>
            <span className="tag3d-meta">
              Gaz {i.gas != null ? Math.round(i.gas) : '–'} · {i.act} · {i.people} kişi
            </span>
            {!i.online && <span className="tag3d-meta">Canlı veri yok</span>}
          </button>
        )
      })}
      <div ref={(el) => (tags.current['central-01'] = el)} className="tag3d hub3d">
        <span className={`link-dot ${cOnline ? 'online' : 'offline'}`} /> Merkez
      </div>
      <div className="scene-bar">
        <span className="muted small">Çevirmek için sürükle, yaklaşmak için odanın etiketine bas</span>
        <div className="seg">
          <button type="button" className={view === 'corner' ? 'on' : ''} onClick={() => look('corner')}>Köşeden</button>
          <button type="button" className={view === 'front' ? 'on' : ''} onClick={() => look('front')}>Önden</button>
        </div>
      </div>
    </section>
  )
}
