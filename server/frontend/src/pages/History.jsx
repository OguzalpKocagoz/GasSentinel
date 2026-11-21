import { useCallback, useEffect, useState } from 'react'
import { Line } from 'react-chartjs-2'
import { get, ref } from 'firebase/database'
import { ACK, ACK_REASON, CAUSE, commandStatus, fmtDuration, fmtTime, LEVEL, personName, ROOM_LABEL, ROOMS } from '../api.js'
import { COLORS, thresholdLine, timeScale } from '../charts.js'
import * as data from '../data.js'
import { db } from '../firebase.js'
import { PRESENCE_STALE_MS } from '../useLive.js'
import { AccessTable } from './Dashboard.jsx'

const RANGES = [
  { id: '1h', label: 'Son 1 saat', ms: 3600e3 },
  { id: '6h', label: 'Son 6 saat', ms: 6 * 3600e3 },
  { id: '24h', label: 'Son 24 saat', ms: 24 * 3600e3 },
  { id: '7d', label: 'Son 7 gün', ms: 7 * 86400e3 },
]

const LOG_TABS = [
  { id: 'alarms', label: 'Alarmlar ve arızalar' },
  { id: 'actuators', label: 'Fan / pencere' },
  { id: 'access', label: 'RFID' },
  { id: 'presence', label: 'Bulunma kayıtları' },
  { id: 'links', label: 'Bağlantı' },
  { id: 'commands', label: 'Komutlar' },
]

export default function History() {
  const [dev, setDev] = useState('paint-01')
  const [range, setRange] = useState('1h')
  const [series, setSeries] = useState(null)
  const [thr, setThr] = useState(null)
  const [error, setError] = useState('')
  const [logTab, setLogTab] = useState('alarms')
  const [tick, setTick] = useState(0)

  const ms = RANGES.find((r) => r.id === range).ms
  const [span, setSpan] = useState({ from: Date.now() - ms, to: Date.now() })

  useEffect(() => {
    const to = Date.now()
    const from = to - ms
    setSpan({ from, to })
    setError('')
    data
      .readings(dev, from, to)
      .then(setSeries)
      .catch((e) => setError(`Veri alınamadı: ${e.message}`))
    get(ref(db, `config/${dev}`))
      .then((s) => setThr(s.val() ? { warn: s.val().warn ?? null, danger: s.val().danger ?? null } : null))
      .catch(() => setThr(null))
  }, [dev, ms, tick])

  const rows = series?.rows || []
  const datasets = [
    {
      label: series?.resolution === '1min' ? 'Gaz (dakika ortalaması)' : 'Gaz (filtreli)',
      data: rows.map((r) => ({ x: r.ts, y: r.filt })),
      borderColor: COLORS.gas,
      backgroundColor: 'rgba(59,130,246,0.1)',
      fill: true,
      pointRadius: 0,
      borderWidth: 1.8,
      yAxisID: 'y',
    },
  ]
  if (series?.resolution === '1min')
    datasets.push({
      label: 'Gaz (dakika en yüksek)',
      data: rows.map((r) => ({ x: r.ts, y: r.max_filt })),
      borderColor: COLORS.gasMax,
      pointRadius: 0,
      borderWidth: 1,
      yAxisID: 'y',
    })
  if (thr?.warn != null) datasets.push({ ...thresholdLine('Uyarı eşiği', thr.warn, COLORS.warn, span.from, span.to), yAxisID: 'y' })
  if (thr?.danger != null)
    datasets.push({ ...thresholdLine('Tehlike eşiği', thr.danger, COLORS.danger, span.from, span.to), yAxisID: 'y' })
  datasets.push(
    {
      label: 'Sıcaklık (°C)',
      data: rows.map((r) => ({ x: r.ts, y: r.temp_c })),
      borderColor: COLORS.temp,
      pointRadius: 0,
      borderWidth: 1.5,
      yAxisID: 'y1',
    },
    {
      label: 'Nem (%)',
      data: rows.map((r) => ({ x: r.ts, y: r.rh })),
      borderColor: COLORS.rh,
      pointRadius: 0,
      borderWidth: 1.5,
      yAxisID: 'y1',
    }
  )

  return (
    <div className="history">
      <section className="card">
        <div className="toolbar">
          <div className="seg">
            {ROOMS.map((d) => (
              <button key={d} className={dev === d ? 'on' : ''} onClick={() => setDev(d)}>
                {ROOM_LABEL[d]}
              </button>
            ))}
          </div>
          <div className="seg">
            {RANGES.map((r) => (
              <button key={r.id} className={range === r.id ? 'on' : ''} onClick={() => setRange(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
          <button className="btn ghost small" onClick={() => setTick((t) => t + 1)}>
            Yenile
          </button>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="chart-lg">
          {rows.length === 0 ? (
            <div className="center muted">Bu aralıkta ölçüm yok</div>
          ) : (
            <Line
              data={{ datasets }}
              options={{
                animation: false,
                maintainAspectRatio: false,
                interaction: { mode: 'nearest', axis: 'x', intersect: false },
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
                scales: {
                  x: { ...timeScale, min: span.from, max: span.to },
                  y: { position: 'left', beginAtZero: true, title: { display: true, text: 'Gaz (ADC)' } },
                  y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: '°C / %' } },
                },
              }}
            />
          )}
        </div>
        <p className="hint">
          {series?.resolution === '1min'
            ? '6 saatten uzun aralıklarda dakikalık ortalamalar gösterilir.'
            : 'Ham ölçümler 7 gün saklanır; daha eski veriler dakikalık ortalama olarak kalır.'}
        </p>
      </section>

      <section className="card">
        <div className="seg wrap">
          {LOG_TABS.map((t) => (
            <button key={t.id} className={logTab === t.id ? 'on' : ''} onClick={() => setLogTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <LogView tab={logTab} span={span} />
      </section>
    </div>
  )
}

function LogView({ tab, span }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setRows(null)
    setError('')
    const { from, to } = span
    const req = {
      alarms: () => data.events(from, to, ['alarm', 'sensor_fault']),
      actuators: () => data.actuators(from, to),
      access: () => data.access(from, to),
      presence: () => data.presence(300),
      links: () => data.events(from, to, ['status', 'link', 'boot']),
      commands: () => data.commands(200),
    }[tab]
    req()
      .then(setRows)
      .catch((e) => setError(`Veri alınamadı: ${e.message}`))
  }, [tab, span.from, span.to])

  useEffect(load, [load])

  if (error) return <div className="error">{error}</div>
  if (!rows) return <div className="muted pad">Yükleniyor…</div>
  if (tab === 'access') return <AccessTable rows={rows} />
  if (!rows.length) return <div className="muted pad">Kayıt yok</div>

  return (
    <div className="table-wrap">
      <table>
        {tab === 'alarms' && (
          <>
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Oda</th>
                <th>Olay</th>
                <th>Gaz</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>
                    <TimeCell e={e} />
                  </td>
                  <td>{ROOM_LABEL[e.dev]}</td>
                  <td>
                    {e.type === 'alarm' ? (
                      <>
                        {LEVEL[e.data.from]?.label || e.data.from} →{' '}
                        <span className={`level-text ${LEVEL[e.data.to]?.cls}`}>{LEVEL[e.data.to]?.label || e.data.to}</span>
                      </>
                    ) : (
                      <span className="bad-text">
                        Sensör arızası ({e.data.sensor}){e.data.detail ? `: ${e.data.detail}` : ''}
                      </span>
                    )}
                  </td>
                  <td>{e.data.gas_filt != null ? Math.round(e.data.gas_filt) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </>
        )}
        {tab === 'actuators' && (
          <>
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Oda</th>
                <th>Hareket</th>
                <th>Neden</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{fmtTime(a.ts, true)}</td>
                  <td>{ROOM_LABEL[a.dev]}</td>
                  <td>
                    {a.target === 'fan'
                      ? `Fan ${a.value ? 'açıldı' : 'kapandı'}`
                      : a.value === 0
                        ? 'Pencere kapandı'
                        : `Pencere ${a.value}° açıldı`}
                  </td>
                  <td>{CAUSE[a.cause] || a.cause || '–'}</td>
                </tr>
              ))}
            </tbody>
          </>
        )}
        {tab === 'presence' && (
          <>
            <thead>
              <tr>
                <th>Kişi</th>
                <th>Oda</th>
                <th>Giriş</th>
                <th>Çıkış</th>
                <th>Süre</th>
                <th>Durum</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>{personName(p)}</td>
                  <td>{ROOM_LABEL[p.room]}</td>
                  <td>{p.in_ts ? fmtTime(p.in_ts, true) : <span className="muted">kayıt yok</span>}</td>
                  <td>{p.out_ts ? fmtTime(p.out_ts, true) : '–'}</td>
                  <td>{p.in_ts && p.out_ts ? fmtDuration(p.out_ts - p.in_ts) : '–'}</td>
                  <td>
                    {p.status === 'open' && Date.now() - (p.in_ts || 0) < PRESENCE_STALE_MS ? (
                      <span className="ok-text">İçeride</span>
                    ) : p.status === 'closed' ? (
                      'Çıktı'
                    ) : (
                      <span className="warn-text" title="Çıkış kaydı yapılmadı">
                        Kapanmadı
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </>
        )}
        {tab === 'links' && (
          <>
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Cihaz</th>
                <th>Olay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>
                    <TimeCell e={e} />
                  </td>
                  <td>{ROOM_LABEL[e.dev]}</td>
                  <td>
                    <LinkText e={e} />
                  </td>
                </tr>
              ))}
            </tbody>
          </>
        )}
        {tab === 'commands' && (
          <>
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Cihaz</th>
                <th>Komut</th>
                <th>Kim</th>
                <th>Sonuç</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const st = commandStatus(c)
                return (
                  <tr key={c.id}>
                    <td>{fmtTime(c.created_ms, true)}</td>
                    <td>{ROOM_LABEL[c.dev]}</td>
                    <td className="mono">
                      {c.cmd} {c.args}
                    </td>
                    <td>{c.created_by || '–'}</td>
                    <td className={st === 'ok' ? 'ok-text' : st === 'sent' ? 'muted' : 'bad-text'}>
                      {ACK[st] || st}
                      {c.reason ? ` (${ACK_REASON[c.reason] || c.reason})` : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </>
        )}
      </table>
    </div>
  )
}

function TimeCell({ e }) {
  return (
    <>
      {fmtTime(e.ts, true)}
      {e.replay && (
        <span className="tag" title="İnternet kesintisinde biriktirilip sonradan gönderildi">
          gecikmeli
        </span>
      )}
      {(e.ts_src === 'received' || e.ts_src === 'derived') && (
        <span className="tag" title="Cihaz saati yoktu; zaman sunucuda hesaplandı">
          ~
        </span>
      )}
    </>
  )
}

function LinkText({ e }) {
  const d = e.data
  if (e.type === 'status') {
    const src = { lwt: 'bağlantı beklenmedik şekilde koptu', watchdog: 'uzun süre veri gelmedi', traffic: 'veri gelmeye başladı' }
    return (
      <span className={d.online ? 'ok-text' : 'bad-text'}>
        {d.online ? 'Çevrim içi' : 'Çevrim dışı'}
        {src[d.source] ? ` (${src[d.source]})` : ''}
      </span>
    )
  }
  if (e.type === 'link') {
    const peer = d.peer === 'broker' ? 'Merkez ↔ internet' : `Merkez ↔ ${ROOM_LABEL[d.peer] || d.peer}`
    return <span className={d.up ? 'ok-text' : 'bad-text'}>{`${peer}: ${d.up ? 'bağlandı' : 'koptu'}`}</span>
  }
  if (e.type === 'boot') {
    const r = { power_on: 'açıldı', watchdog: 'watchdog ile yeniden başladı', brownout: 'düşük gerilimle yeniden başladı' }
    return <span>{`Cihaz ${r[d.reason] || 'yeniden başladı'}${d.fw ? ` (yazılım ${d.fw})` : ''}`}</span>
  }
  return <span>{e.type}</span>
}
