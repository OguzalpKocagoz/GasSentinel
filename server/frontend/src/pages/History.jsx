import { useCallback, useEffect, useState } from 'react'
import { Line } from 'react-chartjs-2'
import { get, ref } from 'firebase/database'
import { ACK, ACK_REASON, CAUSE, commandStatus, fmtInside, fmtTime, LEVEL, personName, ROOM_LABEL } from '../api.js'
import ErrorBoundary from '../ErrorBoundary.jsx'
import TableWrap from '../TableWrap.jsx'
import { COLORS, thresholdLine, timeScale } from '../charts.js'
import * as data from '../data.js'
import { db } from '../firebase.js'
import { PRESENCE_STALE_MS, roomLink } from '../useLive.js'
import { AccessTable } from './Dashboard.jsx'

const RANGES = [
  { id: '1h', label: 'Son 1 saat', ms: 3600e3 },
  { id: '6h', label: 'Son 6 saat', ms: 6 * 3600e3 },
  { id: '24h', label: 'Son 24 saat', ms: 24 * 3600e3 },
  { id: '7d', label: 'Son 7 gün', ms: 7 * 86400e3 },
]

const LOG_TABS = [
  { id: 'measurements', label: 'Ölçümler' },
  { id: 'presence', label: 'Giriş-çıkış' },
  { id: 'exposure', label: 'Maruziyet' },
  { id: 'alarms', label: 'Alarm & arıza' },
  { id: 'actuators', label: 'Fan / pencere' },
  { id: 'access', label: 'Kart okuma' },
  { id: 'commands', label: 'Komutlar', admin: true },
  { id: 'diagnostics', label: 'Sistem / gecikme' },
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

const seconds = (ms) => ms == null ? '—' : `${(ms / 1000).toFixed(3)} sn`

export default function History({ rooms, isAdmin, live, now }) {
  const [dev, setDev] = useState(rooms[0])
  const [range, setRange] = useState('1h')
  const [series, setSeries] = useState(null)
  const [thr, setThr] = useState(null)
  const [error, setError] = useState('')
  const [logTab, setLogTab] = useState('measurements')
  const [tick, setTick] = useState(0)
  const [personFilter, setPersonFilter] = useState('all')
  const [liveMode, setLiveMode] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [selectedTs, setSelectedTs] = useState(null)
  const [allRows, setAllRows] = useState([])

  const ms = RANGES.find((r) => r.id === range).ms
  const [span, setSpan] = useState({ from: Date.now() - ms, to: Date.now() })

  useEffect(() => {
    let cancelled = false
    const to = Date.now()
    const from = to - ms
    setSpan({ from, to })
    setError('')
    setRefreshing(true)
    Promise.all([
      data.readings(dev, from, to),
      get(ref(db, `config/${dev}`)).then((s) => s.val()),
    ]).then(([nextSeries, cfg]) => {
      if (cancelled) return
      setSeries(nextSeries)
      setThr(cfg ? { warn: cfg.warn ?? null, danger: cfg.danger ?? null } : null)
      setLastUpdated(Date.now())
    }).catch((e) => {
      if (!cancelled) setError(`Veri alınamadı: ${e.message}`)
    }).finally(() => {
      if (!cancelled) setRefreshing(false)
    })
    return () => { cancelled = true }
  }, [dev, ms, tick, liveMode])

  const refreshNow = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    if (liveMode) {
      refreshNow()
      const timer = window.setInterval(refreshNow, 60_000)
      return () => window.clearInterval(timer)
    }
    const timer = window.setInterval(refreshNow, 60_000)
    return () => window.clearInterval(timer)
  }, [liveMode, refreshNow])

  const deviceOffline = live ? roomLink(live, dev, now) === 'offline' : false
  const deviceUnknown = live ? roomLink(live, dev, now) === 'unknown' : false

  useEffect(() => {
    if (liveMode && (deviceOffline || deviceUnknown)) setLiveMode(false)
  }, [liveMode, deviceOffline, deviceUnknown])

  const rows = series?.rows || []
  const datasets = [
    {
      label: series?.resolution === '1min' ? 'Gaz (dakika ortalaması)' : 'Gaz (filtreli)',
      data: rows.map((r) => ({ x: r.ts, y: r.filt })),
      borderColor: COLORS.gas,
      backgroundColor: 'rgba(59,130,246,0.1)',
      fill: true,
      pointRadius: selectedTs == null ? 0 : rows.map((r) => Math.abs((r.ts || 0) - selectedTs) < 1500 ? 7 : 0),
      borderWidth: 1.8,
      yAxisID: 'y',
    },
  ]
  if (series?.resolution === '1min')
    datasets.push({
      label: 'Gaz (dakika en yüksek)',
      data: rows.map((r) => ({ x: r.ts, y: r.max_filt })),
      borderColor: COLORS.gasMax,
      pointRadius: selectedTs == null ? 0 : rows.map((r) => Math.abs((r.ts || 0) - selectedTs) < 1500 ? 7 : 0),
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
      pointRadius: selectedTs == null ? 0 : rows.map((r) => Math.abs((r.ts || 0) - selectedTs) < 1500 ? 7 : 0),
      borderWidth: 1.5,
      yAxisID: 'y1',
    },
    {
      label: 'Nem (%)',
      data: rows.map((r) => ({ x: r.ts, y: r.rh })),
      borderColor: COLORS.rh,
      pointRadius: selectedTs == null ? 0 : rows.map((r) => Math.abs((r.ts || 0) - selectedTs) < 1500 ? 7 : 0),
      borderWidth: 1.5,
      yAxisID: 'y1',
    }
  )

  const narrow = window.innerWidth <= 640 // telefonda eksen başlıkları grafiği daraltmasın

  const filteredValues = (name) => rows.map((row) => Number(row[name])).filter((value) => Number.isFinite(value))
  const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const max = (values) => values.length ? Math.max(...values) : null
  const gasValues = filteredValues('filt')
  const tempValues = filteredValues('temp_c')
  const humidityValues = filteredValues('rh')
  const historySummary = {
    count: rows.length,
    gasAvg: average(gasValues),
    gasMax: max(gasValues),
    tempAvg: average(tempValues),
    humidityAvg: average(humidityValues),
  }

  useEffect(() => {
    let cancelled = false
    data.allReadings(dev).then((result) => {
      if (!cancelled) setAllRows(result.rows)
    }).catch(() => {
      if (!cancelled) setAllRows([])
    })
    return () => { cancelled = true }
  }, [dev, tick, liveMode])

  return (
    <div className="history">
      <section className="card history-controls-card">
        <div className="history-controls">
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
            <button className="btn ghost small" disabled={refreshing} onClick={refreshNow}>
              {refreshing ? 'Yenileniyor…' : 'Yenile'}
            </button>
            <button
              className={`btn small ${liveMode ? 'primary' : 'ghost'}`}
              disabled={deviceOffline || deviceUnknown}
              onClick={() => setLiveMode((value) => !value)}
            >
              {liveMode ? 'Canlı izlemeyi durdur' : 'Canlı izleme'}
            </button>
            <button className="btn ghost small" onClick={() => exportRows(rows, dev)}>CSV dışa aktar</button>
          </div>
          <div className="refresh-status" role="status">
            <span className={liveMode ? 'live-dot' : 'dot'} />
            {liveMode ? 'Canlı izleme açık · otomatik yenileme 60 sn' : 'Otomatik yenileme 60 sn'}
            <span className="muted">Son güncelleme: {lastUpdated ? fmtTime(lastUpdated, true) : 'henüz yok'}</span>
          </div>
          {(deviceOffline || deviceUnknown) && (
            <div className="warn-box">
              <b>{ROOM_LABEL[dev]} çevrim dışı veya bağlantısı bilinmiyor.</b>{' '}
              Aşağıdaki veriler geçmiş kayıtlarıdır; canlı veri gibi değerlendirilmemelidir.
              {liveMode && ' Canlı izleme cihaz bağlantısı gelene kadar durduruldu.'}
            </div>
          )}
          {error && <div className="error">{error}</div>}
        </div>
      </section>

      <section className="card history-chart-card">
        <div className="history-chart-head">
          <div>
            <h2>Geçmiş görünümü</h2>
            <p className="hint">Seçili zaman aralığı: {RANGES.find((item) => item.id === range)?.label}</p>
          </div>
          <div className="history-kpis">
            <div><span>Örnek</span><b>{historySummary.count}</b></div>
            <div><span>Gaz ort.</span><b>{historySummary.gasAvg == null ? '—' : Math.round(historySummary.gasAvg)}</b></div>
            <div><span>Gaz tep.</span><b>{historySummary.gasMax == null ? '—' : Math.round(historySummary.gasMax)}</b></div>
            <div><span>Sıcaklık</span><b>{historySummary.tempAvg == null ? '—' : `${historySummary.tempAvg.toFixed(1)}°C`}</b></div>
            <div><span>Nem</span><b>{historySummary.humidityAvg == null ? '—' : `${historySummary.humidityAvg.toFixed(1)}%`}</b></div>
          </div>
        </div>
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
                  y: { position: 'left', beginAtZero: true, title: { display: !narrow, text: 'Gaz (ADC)' } },
                  y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: !narrow, text: '°C / %' } },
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

      <section className="card history-records-card">
        <div className="history-records-head">
          <div>
            <h2>Kayıtlar</h2>
            <p className="hint">Son kayıtlar ve olaylar; grafik zaman seçimine bağlı kalmadan listelenir.</p>
          </div>
        </div>
        <nav className="history-record-tabs" aria-label="Geçmiş kayıt türleri">
          {LOG_TABS.filter((t) => isAdmin || !t.admin).map((t) => (
            <button key={t.id} className={logTab === t.id ? 'on' : ''} onClick={() => setLogTab(t.id)}>
              {t.id === 'actuators' && rooms.length === 1 ? (rooms[0] === 'paint-01' ? 'Fan' : 'Pencere') : t.label}
            </button>
          ))}
        </nav>
        {/* key: sekme değişince önceki sekmenin kayıtları yeni tabloya düşmesin */}
        {logTab === 'measurements' ? (
          <SensorTable
            rows={allRows}
            dev={dev}
            cfg={thr}
            selectedTs={selectedTs}
            onSelect={(ts) => {
              setSelectedTs(ts)
              document.querySelector('.history .chart-lg')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }}
          />
        ) : logTab === 'diagnostics' ? (
          <LatencyView series={allRows.length ? { resolution: 'raw' } : { resolution: 'raw' }} rows={allRows} setRange={setRange} />
        ) : (
          <ErrorBoundary key={`${logTab}-${tick}`}>
            <LogView
              tab={logTab}
              span={span}
              room={isAdmin ? null : rooms[0]}
              personFilter={personFilter}
              setPersonFilter={setPersonFilter}
              refreshKey={tick}
            />
          </ErrorBoundary>
        )}
      </section>
    </div>
  )
}

function SensorTable({ rows, dev, cfg, selectedTs, onSelect }) {
  const [alarmFilter, setAlarmFilter] = useState('all')
  const [actuatorFilter, setActuatorFilter] = useState('all')
  const [sortNewest, setSortNewest] = useState(true)
  const [page, setPage] = useState(1)
  const pageSize = 50

  const levelOfRow = (row) => {
    if (row.level) return row.level
    const value = row.filt
    if (value == null) return 'unknown'
    const warn = cfg?.warn ?? 1500
    const danger = cfg?.danger ?? 2500
    return value >= danger ? 'danger' : value >= warn ? 'warn' : 'normal'
  }

  const actuatorOfRow = (row, devName) => {
    if (row.diag?.actuator_on == null) return 'unknown'
    return row.diag.actuator_on ? (devName === 'paint-01' ? 'fan-on' : 'window-open')
      : (devName === 'paint-01' ? 'fan-off' : 'window-closed')
  }

  useEffect(() => setPage(1), [alarmFilter, actuatorFilter, sortNewest, dev])

  const recent = rows.slice(-500)
  const filtered = recent.filter((row) => {
    const alarmOk = alarmFilter === 'all' || levelOfRow(row) === alarmFilter
    const actuator = actuatorOfRow(row, dev)
    const actuatorOk = actuatorFilter === 'all' || actuator === actuatorFilter
    return alarmOk && actuatorOk
  }).sort((a, b) => sortNewest ? (b.ts || 0) - (a.ts || 0) : (a.ts || 0) - (b.ts || 0))
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, pageCount)
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  const exportSensor = () => {
    const columns = ['Zaman', 'Gaz ham', 'Gaz filtreli', 'Sicaklik C', 'Nem %', 'Alarm', 'Aktuator']
    const csv = [columns.join(','), ...filtered.map((row) => {
      const alarm = levelOfRow(row)
      const actuator = actuatorOfRow(row, dev)
      return [fmtTime(row.ts, true), row.raw ?? '', row.filt ?? '', row.temp_c ?? '', row.rh ?? '', alarm, actuator]
        .map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',')
    })].join('\n')
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `gassentinel-${dev}-olcumler-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return <section className="card">
    <div className="row">
      <h2>Ölçüm kayıtları</h2>
      <button className="btn ghost small" onClick={exportSensor} disabled={!filtered.length}>CSV dışa aktar</button>
    </div>
    <div className="form-row sensor-filters">
      <label>Alarm
        <select value={alarmFilter} onChange={(event) => setAlarmFilter(event.target.value)}>
          <option value="all">Tümü</option><option value="normal">Normal</option><option value="warn">Uyarı</option>
          <option value="danger">Tehlike</option><option value="fault">Sensör arızası</option><option value="unknown">Belirsiz</option>
        </select>
      </label>
      <label>Aktüatör
        <select value={actuatorFilter} onChange={(event) => setActuatorFilter(event.target.value)}>
          <option value="all">Tümü</option>
          {dev === 'paint-01'
            ? <><option value="fan-on">Fan açık</option><option value="fan-off">Fan kapalı</option></>
            : <><option value="window-open">Pencere açık</option><option value="window-closed">Pencere kapalı</option></>}
          <option value="unknown">Bilinmiyor</option>
        </select>
      </label>
      <label>Sıralama
        <select value={sortNewest ? 'newest' : 'oldest'} onChange={(event) => setSortNewest(event.target.value === 'newest')}>
          <option value="newest">En yeni</option><option value="oldest">En eski</option>
        </select>
      </label>
    </div>
    {!visible.length ? <div className="muted pad">Seçili filtrelere uygun ölçüm yok.</div> :
      <TableWrap><table className="sensor-table">
        <thead><tr><th>Zaman</th><th>Gaz ham</th><th>Gaz filtreli</th><th>°C</th><th>Nem</th><th>Alarm</th><th>Aktüatör</th></tr></thead>
        <tbody>{visible.map((row) => {
          const alarm = levelOfRow(row)
          const actuator = actuatorOfRow(row, dev)
          const actuatorLabel = {
            'fan-on': 'Fan açık', 'fan-off': 'Fan kapalı', 'window-open': 'Pencere açık',
            'window-closed': 'Pencere kapalı', unknown: '—',
          }[actuator]
          return <tr
            key={row.id || row.ts}
            className={selectedTs === row.ts ? 'selected-row' : ''}
            onClick={() => onSelect(row.ts)}
            title="Grafikte işaretlemek için tıklayın"
          >
            <td data-label="Zaman">{fmtTime(row.ts, true)}</td>
            <td data-label="Gaz ham">{row.raw == null ? '—' : Math.round(row.raw)}</td>
            <td data-label="Gaz filtreli">{row.filt == null ? '—' : Math.round(row.filt)}</td>
            <td data-label="°C">{row.temp_c == null ? '—' : `${Number(row.temp_c).toFixed(1)}°C`}</td>
            <td data-label="Nem">{row.rh == null ? '—' : `${Number(row.rh).toFixed(1)}%`}</td>
            <td data-label="Alarm"><span className={`level-text lv-${alarm}`}>{LEVEL[alarm]?.label || 'Belirsiz'}</span></td>
            <td data-label="Aktüatör">{actuatorLabel}</td>
          </tr>
        })}</tbody>
      </table></TableWrap>
    }
    <div className="table-pagination">
      <span className="muted">{filtered.length} kayıt · Sayfa {safePage}/{pageCount}</span>
      <div className="inline">
        <button className="btn ghost small" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Önceki</button>
        <button className="btn ghost small" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Sonraki</button>
      </div>
    </div>
  </section>
}

function LatencyView({ series, rows, setRange }) {
  const [showHelp, setShowHelp] = useState(false)
  const exportLatency = () => {
    const columns = ['Sunucu zamanı','Ornek','Ornek-HTTP ms','Onceki HTTP RTT ms','Aktuator ms','Aktuator ornek','Merkez kuyrugu ms','MQTT-sunucu ms','Merkez-sunucu ms','Toplam tahmin sn']
    const detail = rows.filter((row) => row.diag).slice(-500).reverse()
    const csv = [columns.join(','), ...detail.map((row) => [
      fmtTime(row.diag.server_rx_epoch_ms, true), row.diag.sample_seq ?? '', row.diag.sample_to_http_ms ?? '',
      row.diag.previous_http_rtt_ms ?? '', row.diag.act_delay_ms ?? '', row.diag.act_sample_seq ?? '',
      row.diag.center_queue_ms ?? '', row.diag.mqtt_to_server_ms ?? '', row.diag.center_to_server_ms ?? '',
      row.diag.estimated_sample_to_server_ms == null ? '' : (row.diag.estimated_sample_to_server_ms / 1000).toFixed(3),
    ].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','))].join('\n')
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `gassentinel-gecikme-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  if (!series) return <div className="muted pad">Ölçümler yükleniyor…</div>
  if (series.resolution !== 'raw') return <div className="muted pad">Tekil test kayıtları için <button className="btn ghost small" onClick={() => setRange('1h')}>Son 1 saati göster</button></div>
  return <>
    <div className="row">
      <h2 className="card-title">Otomatik test kayıtları</h2>
      <div className="inline">
        <button className="btn ghost small" onClick={exportLatency}>CSV dışa aktar</button>
        <button type="button" className="btn ghost small" aria-label="Gecikme ölçümlerini açıkla" aria-expanded={showHelp}
          onClick={() => setShowHelp((value) => !value)}>ⓘ Açıklama</button>
      </div>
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
      <tbody>{rows.filter((r) => r.diag).slice(-100).reverse().map((r) => <tr key={r.id}>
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

function LogView({ tab, span, room, personFilter, setPersonFilter, refreshKey }) {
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
      data.personnelExposure(0, Date.now(), room).then((r) => alive && setRows(r)).catch((e) => alive && fail(e))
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
  }, [tab, span.from, span.to, room, refreshKey])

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
  const [exposureRange, setExposureRange] = useState('all')
  const [sortBy, setSortBy] = useState('duration')
  const people = [...new Map(rows.map((p) => [p.uid, personName(p)])).entries()]
  const now = Date.now()
  const rangeMs = { '1h': 3600000, '24h': 86400000, '7d': 604800000 }[exposureRange]
  const visible = rows
    .filter((p) => personFilter === 'all' || p.uid === personFilter)
    .filter((p) => !rangeMs || (p.in_ts || p.out_ts || 0) >= now - rangeMs)
    .sort((a, b) => sortBy === 'gas'
      ? (b.gas_twa || 0) - (a.gas_twa || 0)
      : sortBy === 'person'
        ? personName(a).localeCompare(personName(b), 'tr')
        : (b.duration_ms || 0) - (a.duration_ms || 0))

  const values = visible.map((p) => p.gas_twa).filter((value) => Number.isFinite(value))
  const gasTwa = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const score = gasTwa == null ? null : Math.min(100, Math.round((gasTwa / 2500) * 100))

  const exportExposure = () => exportTable(visible, 'personel-maruziyet')

  return <>
    <div className="exposure-toolbar">
      <div className="form-row">
        <label>Zaman aralığı
          <select value={exposureRange} onChange={(event) => setExposureRange(event.target.value)}>
            <option value="all">Tüm oturumlar</option>
            <option value="1h">Son 1 saat</option>
            <option value="24h">Son 24 saat</option>
            <option value="7d">Son 7 gün</option>
          </select>
        </label>
        <label>Personel
          <select value={personFilter} onChange={(event) => setPersonFilter(event.target.value)}>
            <option value="all">Tüm personel</option>
            {people.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}
          </select>
        </label>
        <label>Sıralama
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
            <option value="duration">İçeride kalma süresi</option>
            <option value="gas">Gaz TWA</option>
            <option value="person">Personel adı</option>
          </select>
        </label>
        <button className="btn ghost small" onClick={exportExposure} disabled={!visible.length}>CSV dışa aktar</button>
      </div>
    </div>
    <div className="grid two">
      <div className="card exposure-summary"><b>Seçili personel gaz TWA</b><div className="zone-value">{gasTwa == null || !Number.isFinite(gasTwa) ? '—' : Math.round(gasTwa)} <span className="unit">ADC</span></div></div>
      <div className="card exposure-summary"><b>Maruziyet skoru</b><div className="zone-value">{score == null || !Number.isFinite(score) ? '—' : `${score}/100`}</div></div>
    </div>
    <p className="hint">TWA, kişinin seçili oturumlarda kaldığı süreyle ağırlıklı gaz ortalamasıdır. Maruziyet skoru TWA’nın 2500 ADC tehlike eşiğine oranıdır.</p>
    {!visible.length
      ? <div className="muted pad">Seçili filtrelere uygun maruziyet kaydı yok.</div>
      : <TableWrap><table><thead><tr><th>Personel</th><th>Oda</th><th>Süre</th><th>Gaz TWA</th><th>Gaz tepe</th><th>Sıcaklık TWA</th><th>Sıcaklık tepe</th><th>Nem TWA</th><th>Ölçüm</th></tr></thead><tbody>{visible.map((p) => <tr key={p.id}><td>{personName(p)}</td><td>{ROOM_LABEL[p.room]}</td><td>{fmtInside(p.duration_ms)}</td><td>{p.gas_twa == null ? '—' : Math.round(p.gas_twa)}</td><td>{p.gas_max == null ? '—' : Math.round(p.gas_max)}</td><td>{p.temp_twa == null ? '—' : `${Number(p.temp_twa).toFixed(1)}°C`}</td><td>{p.temp_max == null ? '—' : `${Number(p.temp_max).toFixed(1)}°C`}</td><td>{p.rh_twa == null ? '—' : `${Number(p.rh_twa).toFixed(1)}%`}</td><td>{p.samples}</td></tr>)}</tbody></table></TableWrap>}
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
