import { Line } from 'react-chartjs-2'
import { fmtAgo, fmtTime, LEVEL, personName, REASON, ROOM_LABEL, ROOMS } from '../api.js'
import { COLORS, thresholdLine, timeScale } from '../charts.js'
import { Card, Chip, Drop, Fan, Signal, Thermo, Users, Window } from '../icons.jsx'
import { centralOnline, inside, roomLink } from '../useLive.js'

const ALARM = ['danger', 'warn', 'fault']

function levelOf(device) {
  return device?.state?.level || device?.telemetry?.level || null
}

/** Seviye bilgisi: cihaz seviye göndermiyorsa ölçüm varken "seviye yok", hiç veri yokken "veri yok". */
function levelInfo(device) {
  const lv = levelOf(device)
  if (LEVEL[lv]) return { key: lv, ...LEVEL[lv] }
  if (device?.telemetry) return { key: 'unknown', label: 'Seviye yok', cls: 'lv-unknown' }
  return { key: 'none', label: 'Veri yok', cls: 'lv-none' }
}

function actuatorText(dev, st) {
  if (dev === 'paint-01') return st?.fan ? (st.fan.on ? 'Fan açık' : 'Fan kapalı') : 'Fan –'
  if (!st?.window) return 'Pencere –'
  return st.window.deg === 0 ? 'Pencere kapalı' : `Pencere ${st.window.deg}°`
}

export default function Dashboard({ live, now }) {
  const alarming = ROOMS.filter((d) => ALARM.includes(levelOf(live.devices[d])))
  const alarms = live.events.filter((e) => e.type === 'alarm').slice(0, 5)
  const danger = alarming.some((d) => levelOf(live.devices[d]) === 'danger')

  return (
    <div className="dash">
      {alarming.length > 0 && (
        <section className={`alarm-banner ${danger ? 'danger' : 'warn'}`} role="alert">
          {alarming.map((d) => {
            const people = inside(live, d, now)
            return (
              <div key={d} className="alarm-row">
                <strong>
                  {ROOM_LABEL[d]}: {LEVEL[levelOf(live.devices[d])]?.label}
                </strong>
                <span>
                  {people.length
                    ? `Odada olduğunu bildiren: ${people.map(personName).join(', ')}`
                    : 'Odada kayıtlı kimse yok'}
                </span>
              </div>
            )
          })}
        </section>
      )}

      <FloorPlan live={live} now={now} />

      <div className="grid rooms">
        {ROOMS.map((dev) => (
          <RoomCard
            key={dev}
            dev={dev}
            device={live.devices[dev]}
            link={roomLink(live, dev, now)}
            spark={live.spark[dev] || []}
            cfg={live.config[dev]}
            people={inside(live, dev, now)}
            now={now}
          />
        ))}
      </div>

      <div className="grid two">
        <section className="card">
          <div className="card-title">
            <Chip />
            <h2>Merkez kontrol</h2>
          </div>
          <CentralInfo live={live} now={now} />
          {alarms.length > 0 && (
            <>
              <h3 className="sub-title">Son alarm değişiklikleri</h3>
              <ul className="timeline">
                {alarms.map((a) => (
                  <li key={a.id}>
                    <span className="muted mono">{fmtTime(a.ts)}</span>
                    <span>
                      {ROOM_LABEL[a.dev]}: {LEVEL[a.data?.from]?.label || a.data?.from} →{' '}
                      <span className={`level-text ${LEVEL[a.data?.to]?.cls}`}>{LEVEL[a.data?.to]?.label || a.data?.to}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section className="card">
          <div className="card-title">
            <Users />
            <h2>Odalardaki kişiler</h2>
          </div>
          <p className="hint">Kartını okutup oda butonuna basan kişiler (beyan edilen bulunma).</p>
          {ROOMS.map((dev) => {
            const people = inside(live, dev, now)
            return (
              <div key={dev} className="presence-room">
                <div className="presence-head">
                  <h3>{ROOM_LABEL[dev]}</h3>
                  <span className="count">{people.length}</span>
                </div>
                {people.length === 0 ? (
                  <div className="muted small">Kimse yok</div>
                ) : (
                  <ul className="people">
                    {people.map((p) => (
                      <li key={p.id}>
                        <span className="avatar">{personName(p).slice(0, 1).toUpperCase()}</span>
                        <span className="grow">{personName(p)}</span>
                        <span className="muted small">{fmtAgo(p.in_ts, now)} girdi</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </section>
      </div>

      <section className="card">
        <div className="card-title">
          <Card />
          <h2>Son RFID işlemleri</h2>
        </div>
        <AccessTable rows={live.access} />
      </section>
    </div>
  )
}

/** Maketin üstten görünümü: Boya odası | Merkez | Kaynak odası. */
function FloorPlan({ live, now }) {
  const central = live.devices['central-01']
  const cOnline = centralOnline(live, now)
  const zone = (dev) => {
    const d = live.devices[dev]
    const lv = levelInfo(d)
    const link = roomLink(live, dev, now)
    const people = inside(live, dev, now).length
    const tel = d?.telemetry
    const isPaint = dev === 'paint-01'
    const on = isPaint ? !!d?.state?.fan?.on : (d?.state?.window?.deg || 0) > 0
    const actLabel = isPaint
      ? d?.state?.fan ? (on ? 'açık' : 'kapalı') : '–'
      : d?.state?.window ? `${d.state.window.deg}°` : '–'
    return (
      <div className={`zone ${lv.cls} ${link !== 'online' ? 'stale' : ''}`}>
        <div className="zone-head">
          <span className="zone-name">{ROOM_LABEL[dev]}</span>
          <span className={`level-pill ${lv.cls}`}>{lv.label}</span>
        </div>
        <div className="zone-value">
          {tel?.filt != null ? Math.round(tel.filt) : '–'}
          <span className="unit">gaz</span>
        </div>
        <div className="zone-meta">
          <span className={on ? 'on' : ''} title={actuatorText(dev, d?.state)}>
            {isPaint ? <Fan spinning={on} /> : <Window deg={d?.state?.window?.deg || 0} />}
            {actLabel}
          </span>
          <span title="Odada olduğunu bildiren kişi sayısı">
            <Users /> {people}
          </span>
          <span className={`link-dot ${link}`} title={link === 'online' ? 'Bağlı' : link === 'offline' ? 'Bağlantı yok' : 'Bilinmiyor'} />
        </div>
      </div>
    )
  }
  return (
    <section className="floor" aria-label="Tesis haritası">
      {zone('paint-01')}
      <div className={`zone hub ${cOnline ? 'online' : 'offline'}`}>
        <div className="zone-head">
          <span className="zone-name">Merkez kontrol</span>
        </div>
        <div className="hub-icon">
          <Chip width={34} height={34} />
        </div>
        <div className="hub-status">
          <i className={`link-dot ${cOnline ? 'online' : 'offline'}`} />
          <b>{cOnline ? 'Çevrim içi' : 'Çevrim dışı'}</b>
          <span className="muted">son veri {fmtAgo(central?.last_seen_ms, now)}</span>
        </div>
      </div>
      {zone('weld-01')}
    </section>
  )
}

/** Gaz değerini eşiklere göre gösteren ölçek çubuğu. */
function GasScale({ value, warn, danger }) {
  const max = danger != null ? danger * 1.3 : 3000
  const pct = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`
  const zone = danger != null && value >= danger ? 'danger' : warn != null && value >= warn ? 'warn' : 'ok'
  return (
    <div className="scale" aria-hidden="true">
      <div className="scale-track">
        {warn != null && <div className="scale-band warn" style={{ left: pct(warn), width: `calc(${pct(danger)} - ${pct(warn)})` }} />}
        {danger != null && <div className="scale-band danger" style={{ left: pct(danger), right: 0 }} />}
        {value != null && <div className={`scale-fill ${zone}`} style={{ width: pct(value) }} />}
      </div>
      <div className="scale-labels">
        <span>0</span>
        {warn != null && <span style={{ left: pct(warn) }}>uyarı {warn}</span>}
        {danger != null && <span style={{ left: pct(danger) }}>tehlike {danger}</span>}
        {warn == null && <span className="right">eşik: cihaz varsayılanı</span>}
      </div>
    </div>
  )
}

function RoomCard({ dev, device, link, spark, cfg, people, now }) {
  const tel = device?.telemetry
  const st = device?.state
  const lv = levelInfo(device)
  const isPaint = dev === 'paint-01'
  const on = isPaint ? !!st?.fan?.on : (st?.window?.deg || 0) > 0

  const from = now - 10 * 60000
  const datasets = [
    {
      label: 'Gaz',
      data: spark.map((p) => ({ x: p.ts, y: p.filt })),
      borderColor: COLORS.gas,
      backgroundColor: (ctx) => {
        const { chart } = ctx
        if (!chart.chartArea) return 'rgba(56,132,255,0.12)'
        const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom)
        g.addColorStop(0, 'rgba(56,132,255,0.35)')
        g.addColorStop(1, 'rgba(56,132,255,0)')
        return g
      },
      fill: true,
      pointRadius: 0,
      borderWidth: 2,
      tension: 0.3,
    },
  ]
  if (cfg?.warn != null) datasets.push(thresholdLine('Uyarı', cfg.warn, COLORS.warn, from, now))
  if (cfg?.danger != null) datasets.push(thresholdLine('Tehlike', cfg.danger, COLORS.danger, from, now))

  return (
    <section className={`card room ${lv.cls} ${link !== 'online' ? 'stale' : ''}`}>
      <div className="room-head">
        <div>
          <h2>{ROOM_LABEL[dev]}</h2>
          <div className="link-line">
            <span className={`link-dot ${link}`} />
            {link === 'online' && 'Bağlı'}
            {link === 'offline' && 'Merkez odaya ulaşamıyor'}
            {link === 'unknown' && `Durum bilinmiyor · son veri ${fmtAgo(tel?.ts, now)}`}
          </div>
        </div>
        <span className={`level-pill big ${lv.cls}`}>{lv.label}</span>
      </div>

      <div className="gas">
        <div className="gas-value">
          {tel?.filt != null ? Math.round(tel.filt) : '–'}
          <span className="unit">ADC</span>
        </div>
        <div className="gas-side">
          <div className="muted small">Gaz (filtreli)</div>
          <div className="muted small">ham {tel?.raw ?? '–'}</div>
        </div>
      </div>
      <GasScale value={tel?.filt} warn={cfg?.warn} danger={cfg?.danger} />

      <div className="metrics">
        <div className="metric">
          <Thermo />
          <div>
            <div className="value">{tel?.temp_c != null ? `${tel.temp_c.toFixed(1)}°C` : '–'}</div>
            <div className="label">Sıcaklık</div>
          </div>
        </div>
        <div className="metric">
          <Drop />
          <div>
            <div className="value">{tel?.rh != null ? `%${Math.round(tel.rh)}` : '–'}</div>
            <div className="label">Nem</div>
          </div>
        </div>
        <div className={`metric ${on ? 'on' : ''}`}>
          {isPaint ? <Fan spinning={on} /> : <Window deg={st?.window?.deg || 0} />}
          <div>
            <div className="value">{actuatorText(dev, st).replace(/^(Fan|Pencere) /, '')}</div>
            <div className="label">
              {isPaint ? 'Fan' : 'Pencere'}
              {st?.mode === 'manual' ? ' · manuel' : st?.mode === 'auto' ? ' · otomatik' : ''}
            </div>
          </div>
        </div>
      </div>

      <div className="spark">
        <Line
          data={{ datasets }}
          options={{
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { intersect: false, mode: 'index' } },
            scales: {
              x: { ...timeScale, min: from, max: now, grid: { display: false } },
              y: { beginAtZero: true, suggestedMax: cfg?.danger ? cfg.danger * 1.2 : 1000, ticks: { maxTicksLimit: 4 } },
            },
          }}
        />
      </div>
      <div className="room-foot">
        <span>
          <Users /> Odada {people.length} kişi
        </span>
        <span className="muted">son 10 dakika</span>
      </div>
    </section>
  )
}

function CentralInfo({ live, now }) {
  const c = live.devices['central-01']
  const st = c?.state
  const online = centralOnline(live, now)
  return (
    <dl className="kv">
      <dt>Durum</dt>
      <dd>
        <span className={`link-dot ${online ? 'online' : 'offline'}`} /> {online ? 'Çevrim içi' : 'Çevrim dışı'}
      </dd>
      <dt>Son veri</dt>
      <dd>{fmtAgo(c?.last_seen_ms, now)}</dd>
      <dt>Yazılım</dt>
      <dd>{c?.status?.fw || '–'}</dd>
      <dt>Wi-Fi sinyali</dt>
      <dd>
        {c?.status?.rssi != null ? (
          <>
            <Signal className="inline-icon" /> {c.status.rssi} dBm
          </>
        ) : (
          '–'
        )}
      </dd>
      <dt>Bekleyen olay</dt>
      <dd>
        {st?.buffered ?? '–'}
        {st?.dropped ? <span className="bad-text"> · {st.dropped} olay kayboldu</span> : null}
      </dd>
      <dt>Kart listesi sürümü</dt>
      <dd className="mono">{st?.cfg_ver ?? '–'}</dd>
    </dl>
  )
}

export function AccessTable({ rows }) {
  if (!rows.length) return <div className="empty">Henüz kart okutulmadı</div>
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Zaman</th>
            <th>Kişi / kart</th>
            <th>Oda</th>
            <th className="hide-sm">Yön</th>
            <th>Sonuç</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="mono">
                {fmtTime(a.ts)}
                {a.replay && (
                  <span className="tag" title="İnternet kesintisinde biriktirilip sonradan gönderildi">
                    gecikmeli
                  </span>
                )}
              </td>
              <td>{a.card_name || <span className="mono">{a.uid}</span>}</td>
              <td>{ROOM_LABEL[a.room] || '–'}</td>
              <td className="hide-sm">{a.dir === 'in' ? 'Giriş' : a.dir === 'out' ? 'Çıkış' : '–'}</td>
              <td>
                <span className={`result ${a.granted ? 'ok' : 'bad'}`}>{REASON[a.reason] || a.reason}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
