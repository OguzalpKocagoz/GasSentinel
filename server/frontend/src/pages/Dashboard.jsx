import { lazy, Suspense, useState } from 'react'
import { Line } from 'react-chartjs-2'
import { fmtAgo, fmtInside, fmtTime, LEVEL, levelOf, personName, REASON, ROOM_LABEL, thresholds } from '../api.js'
import TableWrap from '../TableWrap.jsx'
import { COLORS, thresholdLine, timeScale } from '../charts.js'
import { Chip, Fan, Signal, Users, Window } from '../icons.jsx'

/** Grafik çizgisi temanın yazı rengiyle çizilir (canvas CSS değişkeni okuyamaz). */
function inkColor() {
  return getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#18191d'
}
import { centralOnline, inside, roomLink } from '../useLive.js'

// three.js büyük olduğu için ayrı dosyada, yalnızca bu sayfada yüklenir.
const Factory3D = lazy(() => import('../scene/Factory3D.jsx'))

/** Seviye bilgisi: cihaz seviye göndermiyorsa ölçüm varken "seviye yok", hiç veri yokken "veri yok". */
function levelInfo(device, cfg) {
  const lv = levelOf(device, cfg)
  if (LEVEL[lv]) return { key: lv, ...LEVEL[lv] }
  if (device?.telemetry) return { key: 'unknown', label: 'Seviye yok', cls: 'lv-unknown' }
  return { key: 'none', label: 'Veri yok', cls: 'lv-none' }
}

function actuatorText(dev, st) {
  if (dev === 'paint-01') return st?.fan ? (st.fan.on ? 'Fan açık' : 'Fan kapalı') : 'Fan –'
  if (!st?.window) return 'Pencere –'
  if (st.window.moving) return st.window.target_deg > st.window.actual_deg ? 'Pencere açılıyor' : 'Pencere kapanıyor'
  return st.window.deg > 0 ? 'Pencere açık' : 'Pencere kapalı'
}

const duration = (ms) => Number.isFinite(ms) && ms >= 0 ? `${ms} ms` : '—'

/** rooms: hesabın görebildiği odalar (yönetici: ikisi, boyacı/kaynakçı: kendi odası). */
export default function Dashboard({ live, now, rooms }) {
  const alarms = live.events.filter((e) => e.type === 'alarm').slice(0, 5)

  const [flat, setFlat] = useState(false) // 3D açılamayan cihazda düz plan gösterilir

  return (
    <div className="dash">
      {flat ? (
        <FloorPlan live={live} now={now} rooms={rooms} />
      ) : (
        <Suspense fallback={<div className="scene center muted">3D model yükleniyor…</div>}>
          <Factory3D live={live} now={now} rooms={rooms} onFail={() => setFlat(true)} />
        </Suspense>
      )}

      <div className={`grid rooms ${rooms.length === 1 ? 'one' : ''}`}>
        {rooms.map((dev) => (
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

      <section className="card">
        <h2 className="card-title">Otomatik gecikme ölçümleri</h2>
        <p className="hint">Son örnek; aktüatör süresi yalnızca yeni bir değişim kaydı geldiğinde görünür ve hangi örnekten kaynaklandığı # ile belirtilir. Ağ tahmini önceki HTTP gidiş dönüş süresinin yarısını kullanır. Pencere süresi servo komutunun bitişidir; mekanik konum sensörü yoktur.</p>
        <TableWrap><table>
          <thead><tr><th>Oda</th><th>Örnek</th><th>Örnek → HTTP</th><th>HTTP gidiş dönüş (önceki)</th><th>Aktüatör komutu</th><th>Merkez → sunucu</th><th>Toplam tahmin</th></tr></thead>
          <tbody>{rooms.map((dev) => {
            const d = live.devices[dev]?.telemetry?.diag || {}
            return <tr key={dev}><td>{ROOM_LABEL[dev]}</td><td>{d.sample_seq ?? '—'}</td>
              <td>{duration(d.sample_to_http_ms)}</td><td>{duration(d.previous_http_rtt_ms)}</td>
              <td>{duration(d.act_delay_ms)}{d.act_delay_ms != null ? ` (#${d.act_sample_seq})` : ''}</td><td>{duration(d.center_to_server_ms)}</td>
              <td>{duration(d.estimated_sample_to_server_ms)}</td></tr>
          })}</tbody>
        </table></TableWrap>
      </section>

      <div className="grid two">
        <section className="card">
          <h2 className="card-title">Merkez kontrol</h2>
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
          <h2 className="card-title">Şu an içeride</h2>
          <p className="hint">Kartını okutup giren ve henüz çıkış yapmayan kişiler.</p>
          {rooms.map((dev) => {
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
                        <span className="grow">
                          {personName(p)}
                          <span className="muted small since">giriş {fmtTime(p.in_ts)}</span>
                        </span>
                        <b className="num">{fmtInside(now - p.in_ts)}</b>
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
        <h2 className="card-title">Son kart okutmaları</h2>
        <AccessTable rows={live.access} />
      </section>
    </div>
  )
}

/** Maketin üstten görünümü: Boya odası | Merkez | Kaynak odası. */
function FloorPlan({ live, now, rooms }) {
  const central = live.devices['central-01']
  const cOnline = centralOnline(live, now)
  const zone = (dev) => {
    const d = live.devices[dev]
    const lv = levelInfo(d, live.config[dev])
    const link = roomLink(live, dev, now)
    const people = inside(live, dev, now).length
    const tel = d?.telemetry
    const isPaint = dev === 'paint-01'
    const on = isPaint ? !!d?.state?.fan?.on : (d?.state?.window?.deg || 0) > 0
    const actLabel = isPaint
      ? d?.state?.fan ? (on ? 'açık' : 'kapalı') : '–'
      : d?.state?.window ? (on ? 'açık' : 'kapalı') : '–'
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
            {isPaint ? <Fan spinning={on} /> : <Window deg={on ? 90 : 0} />}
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
    <section className={`floor ${rooms.length === 1 ? 'one' : ''}`} aria-label="Tesis haritası">
      {rooms.includes('paint-01') && zone('paint-01')}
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
      {rooms.includes('weld-01') && zone('weld-01')}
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
      </div>
    </div>
  )
}

function RoomCard({ dev, device, link, spark, cfg, people, now }) {
  const tel = device?.telemetry
  const st = device?.state
  const lv = levelInfo(device, cfg)
  const thr = thresholds(cfg)
  const isPaint = dev === 'paint-01'
  const on = isPaint ? !!st?.fan?.on : (st?.window?.deg || 0) > 0

  const from = now - 10 * 60000
  const datasets = [
    {
      label: 'Gaz',
      data: spark.map((p) => ({ x: p.ts, y: p.filt })),
      borderColor: inkColor(),
      backgroundColor: 'rgba(255,204,47,0.28)',
      fill: true,
      pointRadius: 0,
      borderWidth: 2,
      tension: 0.3,
    },
  ]
  const peak = Math.max(0, ...spark.map((p) => p.filt || 0))
  if (peak >= thr.warn * 0.6) datasets.push(thresholdLine('Uyarı', thr.warn, COLORS.warn, from, now))
  if (peak >= thr.danger * 0.6) datasets.push(thresholdLine('Tehlike', thr.danger, COLORS.danger, from, now))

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
      <GasScale value={tel?.filt} warn={thr.warn} danger={thr.danger} />

      <div className="metrics">
        <div className="metric">
          <div>
            <div className="value">{tel?.temp_c != null ? `${tel.temp_c.toFixed(1)}°C` : '–'}</div>
            <div className="label">Sıcaklık</div>
          </div>
        </div>
        <div className="metric">
          <div>
            <div className="value">{tel?.rh != null ? `%${Math.round(tel.rh)}` : '–'}</div>
            <div className="label">Nem</div>
          </div>
        </div>
        <div className={`metric ${on ? 'on' : ''}`}>
          {isPaint ? <Fan spinning={on} /> : <Window deg={on ? 90 : 0} />}
          <div>
            <div className="value">{actuatorText(dev, st).replace(/^(Fan|Pencere) /, '')}</div>
            <div className="label">
              {isPaint ? 'Fan' : 'Pencere'}
              {st?.mode === 'manual' ? ', manuel' : st?.mode === 'auto' ? ', otomatik' : ''}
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
              y: { beginAtZero: true, suggestedMax: 1000, ticks: { maxTicksLimit: 4 } },
            },
          }}
        />
      </div>
      <div className="room-foot">
        <span>
          Odada {people.length} kişi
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
    <TableWrap>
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
              <td>{a.dir === 'in' ? 'Giriş' : a.dir === 'out' ? 'Çıkış' : '–'}</td>
              <td>
                <span className={`result ${a.granted ? 'ok' : 'bad'}`}>{REASON[a.reason] || a.reason}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  )
}
