import { Line } from 'react-chartjs-2'
import { fmtAgo, fmtTime, LEVEL, personName, REASON, ROOM_LABEL, ROOMS } from '../api.js'
import { COLORS, thresholdLine, timeScale } from '../charts.js'
import { centralOnline, inside, roomLink } from '../useLive.js'

export default function Dashboard({ live, now }) {
  const level = (dev) => {
    const d = live.devices[dev]
    return d?.state?.level || d?.telemetry?.level || null
  }
  const alarming = ROOMS.filter((d) => ['danger', 'warn', 'fault'].includes(level(d)))
  const alarms = live.events.filter((e) => e.type === 'alarm').slice(0, 5)

  return (
    <div className="dash">
      {alarming.length > 0 && (
        <section className={`alarm-banner ${alarming.some((d) => level(d) === 'danger') ? 'danger' : 'warn'}`}>
          {alarming.map((d) => {
            const people = inside(live, d, now)
            return (
              <div key={d} className="alarm-row">
                <strong>
                  {ROOM_LABEL[d]}: {LEVEL[level(d)]?.label}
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
          <h2>Merkez kontrol</h2>
          <CentralInfo live={live} now={now} />
          {alarms.length > 0 && (
            <>
              <h3>Son alarm değişiklikleri</h3>
              <ul className="list compact">
                {alarms.map((a) => (
                  <li key={a.id}>
                    <span className="muted">{fmtTime(a.ts)}</span> {ROOM_LABEL[a.dev]}:{' '}
                    {LEVEL[a.data?.from]?.label || a.data?.from} →{' '}
                    <span className={`level-text ${LEVEL[a.data?.to]?.cls}`}>{LEVEL[a.data?.to]?.label || a.data?.to}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section className="card">
          <h2>Odalardaki kişiler</h2>
          <p className="hint">Kartını okutup oda butonuna basan kişiler (beyan edilen bulunma).</p>
          {ROOMS.map((dev) => {
            const people = inside(live, dev, now)
            return (
              <div key={dev} className="presence-room">
                <h3>{ROOM_LABEL[dev]}</h3>
                {people.length === 0 ? (
                  <div className="muted">Kimse yok</div>
                ) : (
                  <ul className="people">
                    {people.map((p) => (
                      <li key={p.id}>
                        <span>{personName(p)}</span>
                        <span className="muted">{fmtAgo(p.in_ts, now)} girdi</span>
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
        <h2>Son RFID işlemleri</h2>
        <AccessTable rows={live.access} />
      </section>
    </div>
  )
}

function RoomCard({ dev, device, link, spark, cfg, people, now }) {
  const tel = device?.telemetry
  const st = device?.state
  const lv = st?.level || tel?.level
  const lvInfo = LEVEL[lv] || { label: 'Veri yok', cls: 'lv-none' }
  const stale = link !== 'online'
  const isPaint = dev === 'paint-01'

  const from = now - 10 * 60000
  const datasets = [
    {
      label: 'Gaz (filtreli)',
      data: spark.map((p) => ({ x: p.ts, y: p.filt })),
      borderColor: COLORS.gas,
      backgroundColor: 'rgba(59,130,246,0.12)',
      fill: true,
      pointRadius: 0,
      borderWidth: 2,
      tension: 0.25,
    },
  ]
  if (cfg?.warn != null) datasets.push(thresholdLine('Uyarı', cfg.warn, COLORS.warn, from, now))
  if (cfg?.danger != null) datasets.push(thresholdLine('Tehlike', cfg.danger, COLORS.danger, from, now))

  const actuator = isPaint
    ? st?.fan ? (st.fan.on ? 'Açık' : 'Kapalı') : '–'
    : st?.window ? (st.window.deg === 0 ? 'Kapalı' : `${st.window.deg}°`) : '–'

  return (
    <section className={`card room ${lvInfo.cls} ${stale ? 'stale' : ''}`}>
      <div className="room-head">
        <h2>{ROOM_LABEL[dev]}</h2>
        <span className={`level-pill ${lvInfo.cls}`}>{lvInfo.label}</span>
      </div>
      <div className="link-line">
        {link === 'online' && <span className="ok-text">● Bağlı</span>}
        {link === 'offline' && <span className="bad-text">● Merkez odaya ulaşamıyor</span>}
        {link === 'unknown' && (
          <span className="muted">● Durum bilinmiyor (merkez çevrim dışı). Son veri {fmtAgo(tel?.ts, now)}</span>
        )}
      </div>

      <div className="metrics">
        <div className="metric big">
          <div className="label">Gaz (filtreli)</div>
          <div className="value">{tel?.filt != null ? Math.round(tel.filt) : '–'}</div>
          <div className="sub">ham {tel?.raw ?? '–'} · ADC</div>
        </div>
        <div className="metric">
          <div className="label">Sıcaklık</div>
          <div className="value">{tel?.temp_c != null ? `${tel.temp_c.toFixed(1)}°C` : '–'}</div>
        </div>
        <div className="metric">
          <div className="label">Nem</div>
          <div className="value">{tel?.rh != null ? `%${Math.round(tel.rh)}` : '–'}</div>
        </div>
        <div className="metric">
          <div className="label">{isPaint ? 'Fan' : 'Pencere'}</div>
          <div className="value">{actuator}</div>
          <div className="sub">
            {st?.mode === 'manual'
              ? `Manuel${st.manual_left_s != null ? ` · ${Math.ceil(st.manual_left_s / 60)} dk kaldı` : ''}`
              : st?.mode === 'auto'
                ? 'Otomatik'
                : ''}
          </div>
        </div>
      </div>

      <div className="spark">
        <Line
          data={{ datasets }}
          options={{
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { x: { ...timeScale, min: from, max: now }, y: { beginAtZero: true, suggestedMax: 3000 } },
          }}
        />
      </div>
      <div className="room-foot muted">
        Odada {people.length} kişi ·{' '}
        {cfg?.warn == null ? 'Eşikler: cihaz varsayılanı' : `Eşikler: ${cfg.warn} / ${cfg.danger}`}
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
      <dt>Merkez ESP</dt>
      <dd>{online ? <span className="ok-text">Çevrim içi</span> : <span className="bad-text">Çevrim dışı</span>}</dd>
      <dt>Son veri</dt>
      <dd>{fmtAgo(c?.last_seen_ms, now)}</dd>
      <dt>Yazılım</dt>
      <dd>{c?.status?.fw || '–'}</dd>
      <dt>Wi-Fi sinyali</dt>
      <dd>{c?.status?.rssi != null ? `${c.status.rssi} dBm` : '–'}</dd>
      <dt>Bekleyen olay</dt>
      <dd>
        {st?.buffered ?? '–'}
        {st?.dropped ? <span className="bad-text"> · {st.dropped} olay kayboldu</span> : null}
      </dd>
      <dt>Kart listesi sürümü</dt>
      <dd>{st?.cfg_ver ?? '–'}</dd>
    </dl>
  )
}

export function AccessTable({ rows }) {
  if (!rows.length) return <div className="muted">Kayıt yok</div>
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Zaman</th>
            <th>Kişi / kart</th>
            <th>Oda</th>
            <th>Yön</th>
            <th>Sonuç</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>
                {fmtTime(a.ts)}
                {a.replay && (
                  <span className="tag" title="İnternet kesintisinde biriktirilip sonradan gönderildi">
                    gecikmeli
                  </span>
                )}
              </td>
              <td>{a.card_name || <span className="mono">{a.uid}</span>}</td>
              <td>{ROOM_LABEL[a.room] || '–'}</td>
              <td>{a.dir === 'in' ? 'Giriş' : a.dir === 'out' ? 'Çıkış' : '–'}</td>
              <td className={a.granted ? 'ok-text' : 'bad-text'}>{REASON[a.reason] || a.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
