import { useEffect, useState } from 'react'
import { Bar, Line } from 'react-chartjs-2'
import { get, ref } from 'firebase/database'
import { ACK, ACK_REASON, CAUSE, commandStatus, fmtInside, fmtTime, LEVEL, personName, ROOM_LABEL } from '../api.js'
import ErrorBoundary from '../ErrorBoundary.jsx'
import TableWrap from '../TableWrap.jsx'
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
  { id: 'presence', label: 'Giriş-çıkış' },
  { id: 'exposure', label: 'Personel maruziyeti' },
  { id: 'alarms', label: 'Alarmlar ve arızalar' },
  { id: 'actuators', label: 'Fan / pencere' },
  { id: 'access', label: 'Kart okutma' },
  { id: 'links', label: 'Bağlantı', admin: true },
  { id: 'commands', label: 'Komutlar', admin: true },
  { id: 'diagnostics', label: 'Gecikme testleri' },
]

function latencyStats(rows, field) {
  const values = rows.map((r) => r.diag?.[field]).filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b)
  const at = (p) => values[Math.ceil(p * values.length) - 1] ?? null
  return { count: values.length, median: at(0.5), p95: at(0.95), max: values.at(-1) ?? null }
}

const LATENCY_FIELDS = [
  ['sample_to_http_ms', 'Örnek → HTTP'],
  ['previous_http_rtt_ms', 'Önceki HTTP RTT'],
  ['act_delay_ms', 'Aktüatör komutu'],
  ['center_queue_ms', 'Merkez kuyruğu'],
  ['mqtt_to_server_ms', 'MQTT → sunucu'],
  ['center_to_server_ms', 'Merkez → sunucu (kuyruk dahil)'],
  ['estimated_sample_to_server_ms', 'Toplam tahmin'],
]

export default function History({ rooms, isAdmin }) {
  const [dev, setDev] = useState(rooms[0])
  const [range, setRange] = useState('1h')
  const [series, setSeries] = useState(null)
  const [thr, setThr] = useState(null)
  const [error, setError] = useState('')
  const [logTab, setLogTab] = useState('presence')
  const [tick, setTick] = useState(0)
  const [chartType, setChartType] = useState('line')
  const [personFilter, setPersonFilter] = useState('all')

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

  const narrow = window.innerWidth <= 640 // telefonda eksen başlıkları grafiği daraltmasın

  return (
    <div className="history">
      <section className="card">
        <div className="toolbar">
          {rooms.length > 1 ? (
            <div className="seg">
              {rooms.map((d) => (
                <button key={d} className={dev === d ? 'on' : ''} onClick={() => setDev(d)}>
                  {ROOM_LABEL[d]}
                </button>
              ))}
            </div>
          ) : (
            <h2>{ROOM_LABEL[dev]}</h2>
          )}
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
          <div className="seg">
            <button className={chartType === 'line' ? 'on' : ''} onClick={() => setChartType('line')}>Çizgi</button>
            <button className={chartType === 'bar' ? 'on' : ''} onClick={() => setChartType('bar')}>Sütun</button>
          </div>
          <button className="btn ghost small" onClick={() => exportRows(rows, dev)}>CSV dışa aktar</button>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="chart-lg">
          {rows.length === 0 ? (
            <div className="center muted">Bu aralıkta ölçüm yok</div>
          ) : (
            chartType === 'line' ? <Line
              data={{ datasets }}
              options={{
                animation: false,
                maintainAspectRatio: false,
                interaction: { mode: 'nearest', axis: 'x', intersect: false },
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
                scales: {
                  x: { ...timeScale, min: span.from, max: span.to },
                  y: { position: 'left', beginAtZero: true, title: { display: !narrow, text: 'Gaz (ADC)' } },
                  y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: !narrow, text: '°C / %' } },
                },
              }}
            /> : <Bar
              data={{ datasets: datasets.filter((d) => !d.label.includes('eşik')) }}
              options={{
                animation: false,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } },
                scales: {
                  x: { ...timeScale, min: span.from, max: span.to },
                  y: { beginAtZero: true, title: { display: !narrow, text: 'Ölçüm' } },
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
          {LOG_TABS.filter((t) => isAdmin || !t.admin).map((t) => (
            <button key={t.id} className={logTab === t.id ? 'on' : ''} onClick={() => setLogTab(t.id)}>
              {t.id === 'actuators' && rooms.length === 1 ? (rooms[0] === 'paint-01' ? 'Fan' : 'Pencere') : t.label}
            </button>
          ))}
        </div>
        {/* key: sekme değişince önceki sekmenin kayıtları yeni tabloya düşmesin */}
        {logTab === 'diagnostics' ? (
          <LatencyView series={series} rows={rows} setRange={setRange} />
        ) : (
          <ErrorBoundary key={logTab}>
            <LogView tab={logTab} span={span} room={isAdmin ? null : rooms[0]} personFilter={personFilter} setPersonFilter={setPersonFilter} />
          </ErrorBoundary>
        )}
      </section>
    </div>
  )
}

const seconds = (ms) => ms == null ? '—' : `${(ms / 1000).toFixed(3)} sn`

function LatencyView({ series, rows, setRange }) {
  const [showHelp, setShowHelp] = useState(false)
  if (!series) return <div className="muted pad">Ölçümler yükleniyor…</div>
  if (series.resolution !== 'raw') return <div className="muted pad">Tekil test kayıtları için <button className="btn ghost small" onClick={() => setRange('1h')}>Son 1 saati göster</button></div>
  return <>
    <div className="row">
      <h2 className="card-title">Otomatik test kayıtları</h2>
      <button type="button" className="btn ghost small" aria-label="Gecikme ölçümlerini açıkla" aria-expanded={showHelp}
        onClick={() => setShowHelp((value) => !value)}>ⓘ Açıklama</button>
    </div>
    {showHelp && <div className="hint" role="note">
      <p><b>Örnek → HTTP:</b> Oda kartının sensörü okuması ile merkeze HTTP isteğini başlatması arasındaki süre.</p>
      <p><b>Önceki HTTP RTT:</b> Önceki isteğin merkeze gidip yanıt dönmesinin toplamı; mevcut örneğin tek yönlü süresi değildir.</p>
      <p><b>Aktüatör:</b> Sensör örneğinden fanın GPIO komutuna veya pencere servo komutunun tamamlanmasına kadar geçen süre. Yanındaki # tetikleyen örnek numarasıdır; gerçek mekanik konum ölçülmez.</p>
      <p><b>Merkez kuyruğu:</b> Yerel HTTP kabulünden MQTT yayınına kadar aynı ESP32 saatiyle ölçülür. Ağ kopuksa bu süre büyür; ESP32 kayıt beklerken yeniden başlarsa ölçülemez.</p>
      <p><b>MQTT → sunucu:</b> MQTT yayın saatiyle sunucu kayıt saati arasındaki fark. Saat eşzamanı kayıksa gerçek ağ gecikmesi gibi yorumlanmamalıdır.</p>
      <p><b>Merkez → sunucu:</b> Kuyruk beklemesi ve MQTT/sunucu aşamasının toplam saat farkı. 2 dakika görünmesi yalnızca ağın 2 dakika sürdüğü anlamına gelmez.</p>
      <p><b>Toplam tahmin:</b> Örnek → HTTP + önceki RTT/2 + merkez → sunucu. Tek yönlü oda ağı doğrudan ölçülemediği için yaklaşık sonuçtur. Saat eşzamanı yoksa boş görünür. Ortanca ve p95 yalnızca ulaşan kayıtlardan hesaplanır.</p>
    </div>}
    <TableWrap><table><thead><tr><th>Aşama</th><th>Kayıt</th><th>Ortanca</th><th>p95</th><th>En yüksek</th></tr></thead>
      <tbody>{LATENCY_FIELDS.map(([field, name]) => {
        const stats = latencyStats(rows, field)
        const total = field === 'estimated_sample_to_server_ms'
        return <tr key={field}><td>{name}</td><td>{stats.count}</td>
          {[stats.median, stats.p95, stats.max].map((n, i) => <td key={i}>{n == null ? '—' : total ? seconds(n) : `${n} ms`}</td>)}</tr>
      })}</tbody>
    </table></TableWrap>
    <TableWrap><table><thead><tr><th>Sunucu zamanı</th><th>Örnek #</th><th>Örnek → HTTP</th><th>Önceki HTTP RTT</th><th>Aktüatör (tetikleyen #)</th><th>Merkez kuyruğu</th><th>MQTT → sunucu</th><th>Merkez → sunucu</th><th>Toplam tahmin (sn)</th></tr></thead>
      <tbody>{rows.filter((r) => r.diag).slice(-30).reverse().map((r) => <tr key={r.id}>
        <td>{fmtTime(r.diag.server_rx_epoch_ms, true)}</td><td>{r.diag.sample_seq ?? '—'}</td>
        {['sample_to_http_ms', 'previous_http_rtt_ms', 'act_delay_ms', 'center_queue_ms', 'mqtt_to_server_ms', 'center_to_server_ms'].map((k) =>
          <td key={k}>{r.diag[k] == null ? '—' : `${r.diag[k]} ms${k === 'act_delay_ms' ? ` (#${r.diag.act_sample_seq})` : ''}`}</td>)}
        <td>{seconds(r.diag.estimated_sample_to_server_ms)}</td>
      </tr>)}</tbody>
    </table></TableWrap>
  </>
}

function exportRows(rows, dev) {
  if (!rows.length) return
  const columns = ['ts', 'filt', 'max_filt', 'raw', 'temp_c', 'rh', 'sample_seq', 'sample_to_http_ms', 'previous_http_rtt_ms', 'act_sample_seq', 'act_delay_ms', 'center_queue_ms', 'mqtt_to_server_ms', 'center_to_server_ms', 'estimated_sample_to_server_s']
  const csv = [columns.join(','), ...rows.map((r) => columns.map((c) =>
    c === 'estimated_sample_to_server_s' ? (r.diag?.estimated_sample_to_server_ms == null ? '' : (r.diag.estimated_sample_to_server_ms / 1000).toFixed(3)) : r[c] ?? r.diag?.[c] ?? '').join(','))].join('\n')
  const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `gassentinel-${dev}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function exportTable(rows, name) {
  if (!rows.length) return
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((c) => c !== 'data')
  const csv = [columns.join(','), ...rows.map((row) => columns.map((c) => String(row[c] ?? '').replaceAll('"', '""')).map((v) => `"${v}"`).join(','))].join('\n')
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `gassentinel-${name}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function LogView({ tab, span, room, personFilter, setPersonFilter }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')

  // Kayıt tabloları canlı dinlenir: yeni kart okutma, alarm vb. sayfa yenilenmeden gelir.
  // Maruziyet ölçümlerden hesaplandığı için yalnızca açılışta ve "Yenile" ile hesaplanır.
  useEffect(() => {
    setRows(null)
    setError('')
    const fail = (e) => setError(`Veri alınamadı: ${e.message}`)
    const { from, to } = span
    if (tab === 'exposure') {
      let alive = true
      data.personnelExposure(from, to, room).then((r) => alive && setRows(r)).catch((e) => alive && fail(e))
      return () => { alive = false }
    }
    const w = data.watch
    return {
      alarms: () => w.events(from, ['alarm', 'sensor_fault'], room, setRows, fail),
      actuators: () => w.actuators(from, room, setRows, fail),
      access: () => w.access(from, room, setRows, fail),
      presence: () => w.presence(300, room, setRows, fail),
      links: () => w.events(from, ['status', 'link', 'boot'], null, setRows, fail),
      commands: () => w.commands(200, setRows, fail),
    }[tab]()
  }, [tab, span.from, span.to, room])

  if (error) return <div className="error">{error}</div>
  if (!rows) return <div className="muted pad">Yükleniyor…</div>
  if (tab === 'access') return <><div className="row"><span className="muted">Kart okutma kayıtları</span><button className="btn ghost small" onClick={() => exportTable(rows, 'kart-okutma')}>CSV dışa aktar</button></div><AccessTable rows={rows} /></>
  if (tab === 'exposure') return <ExposureTable rows={rows} personFilter={personFilter} setPersonFilter={setPersonFilter} />
  if (!rows.length) return <div className="muted pad">Kayıt yok</div>

  return (
    <TableWrap>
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
                        : 'Pencere açıldı'}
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
                <th>İçeride kaldığı süre</th>
                <th>Durum</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const inNow = p.status === 'open' && p.in_ts && Date.now() - p.in_ts < PRESENCE_STALE_MS
                return (
                <tr key={p.id}>
                  <td>{personName(p)}</td>
                  <td>{ROOM_LABEL[p.room]}</td>
                  <td>{p.in_ts ? fmtTime(p.in_ts, true) : <span className="muted">kayıt yok</span>}</td>
                  <td>{p.out_ts ? fmtTime(p.out_ts, true) : '–'}</td>
                  <td>{inNow ? fmtInside(Date.now() - p.in_ts) : p.in_ts && p.out_ts ? fmtInside(p.out_ts - p.in_ts) : '–'}</td>
                  <td>
                    {inNow ? (
                      <span className="ok-text">İçeride</span>
                    ) : p.status === 'closed' ? (
                      'Çıktı'
                    ) : (
                      <span className="warn-text" title="Çıkış kaydı yapılmadı">
                        Çıkış kaydı yok
                      </span>
                    )}
                  </td>
                </tr>
                )
              })}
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
                <th>Sunucu → merkez</th><th>Merkez → oda RTT</th><th>Merkez → yanıt</th><th>Uçtan uca</th>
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
                    <td>{c.server_to_center_ms == null ? '—' : `${c.server_to_center_ms} ms`}</td>
                    <td>{c.room_http_rtt_ms == null ? '—' : `${c.room_http_rtt_ms} ms`}</td>
                    <td>{c.center_to_ack_ms == null ? '—' : `${c.center_to_ack_ms} ms`}</td>
                    <td>{seconds(c.end_to_end_ms)}</td>
                  </tr>
                )
              })}
            </tbody>
          </>
        )}
      </table>
    </TableWrap>
  )
}

function ExposureTable({ rows, personFilter, setPersonFilter }) {
  const people = [...new Map(rows.map((p) => [p.uid, personName(p)])).entries()]
  const visible = personFilter === 'all' ? rows : rows.filter((p) => p.uid === personFilter)
  const gasTwa = visible.length ? visible.reduce((s, p) => s + (p.gas_twa || 0), 0) / visible.filter((p) => p.gas_twa != null).length : null
  const score = gasTwa == null ? null : Math.min(100, Math.round((gasTwa / 2500) * 100))
  return <>
    <div className="row"><span className="hint">TWA, kişinin içeride kaldığı süredeki ölçümlerin zaman ağırlıklı ortalamasıdır. Skor gaz TWA’sının 2500 ADC tehlike eşiğine oranıdır.</span><select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)}><option value="all">Tüm personel</option>{people.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}</select><button className="btn ghost small" onClick={() => exportTable(visible, 'personel-maruziyet')}>CSV dışa aktar</button></div>
    <div className="grid two"><div className="card"><b>Seçili personel gaz TWA</b><div className="zone-value">{gasTwa == null || !Number.isFinite(gasTwa) ? '–' : Math.round(gasTwa)} <span className="unit">ADC</span></div></div><div className="card"><b>Maruziyet skoru</b><div className="zone-value">{score == null || !Number.isFinite(score) ? '–' : `${score}/100`}</div></div></div>
    {visible.length > 0 && <div className="chart-lg"><Bar data={{ labels: visible.map((p) => personName(p)), datasets: [{ label: 'Gaz TWA (ADC)', data: visible.map((p) => p.gas_twa), backgroundColor: COLORS.gas }, { label: 'Sıcaklık TWA (°C)', data: visible.map((p) => p.temp_twa), backgroundColor: COLORS.temp }] }} options={{ animation: false, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true } } }} /></div>}
    <TableWrap><table><thead><tr><th>Personel</th><th>Oda</th><th>Süre</th><th>Gaz TWA</th><th>Gaz tepe</th><th>Sıcaklık TWA</th><th>Sıcaklık tepe</th><th>Nem TWA</th><th>Ölçüm</th></tr></thead><tbody>{visible.map((p) => <tr key={p.id}><td>{personName(p)}</td><td>{ROOM_LABEL[p.room]}</td><td>{fmtInside(p.duration_ms)}</td><td>{p.gas_twa == null ? '–' : Math.round(p.gas_twa)}</td><td>{p.gas_max == null ? '–' : Math.round(p.gas_max)}</td><td>{p.temp_twa == null ? '–' : `${Number(p.temp_twa).toFixed(1)}°C`}</td><td>{p.temp_max == null ? '–' : `${Number(p.temp_max).toFixed(1)}°C`}</td><td>{p.rh_twa == null ? '–' : `${Number(p.rh_twa).toFixed(1)}%`}</td><td>{p.samples}</td></tr>)}</tbody></table></TableWrap>
  </>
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
