import { useEffect, useState } from 'react'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { AlarmBanner, SoundToggle, useAlarm } from './Alarm.jsx'
import { api, ROLE_LABEL, roomsOf } from './api.js'
import { auth, firebaseConfigured } from './firebase.js'
import ErrorBoundary from './ErrorBoundary.jsx'
import { Brand, Moon, Sun } from './icons.jsx'
import { centralOnline, useLive, useNow } from './useLive.js'
import Login, { readMode } from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import History from './pages/History.jsx'
import Admin from './pages/Admin.jsx'

const TABS = [
  { id: 'dash', label: 'Genel' },
  { id: 'history', label: 'Geçmiş' },
  { id: 'admin', label: 'Yönetim', admin: true },
]

function readTab() {
  try {
    return localStorage.getItem('fab.tab') || 'dash'
  } catch {
    return 'dash'
  }
}

export default function App() {
  const [user, setUser] = useState(undefined) // undefined: bekleniyor, null: giriş yok
  const [rejection, setRejection] = useState(null) // { text }: her ret yeni nesne, aynı uyarı tekrar gösterilebilsin

  useEffect(() => {
    if (!firebaseConfigured) return
    return onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) return setUser(null)
      try {
        const me = await api('/api/me')
        const wantsAdmin = readMode() === 'admin'
        if (wantsAdmin !== (me.role === 'admin')) {
          setRejection({
            text: wantsAdmin
              ? 'Bu hesap yönetici değil. Personel girişini kullanın.'
              : 'Bu bir yönetici hesabı. Yönetici girişini kullanın.',
          })
          setUser(null)
          await signOut(auth)
          return
        }
        setUser(me)
      } catch (e) {
        setRejection({ text: e.message })
        setUser(null)
        if (e.status === 401 || e.status === 403) await signOut(auth)
      }
    })
  }, [])

  if (!firebaseConfigured)
    return (
      <div className="login-wrap">
        <div className="card login">
          <h1>Ayar eksik</h1>
          <p className="muted">
            Firebase web ayarları (VITE_FIREBASE_*) tanımlanmamış. Kurulum için server/README.md dosyasına bakın.
          </p>
        </div>
      </div>
    )
  if (user === undefined) return <div className="center muted">Yükleniyor…</div>
  if (!user)
    return (
      <>
        <Login rejection={rejection} />
        <div className="login-theme">
          <ThemeToggle />
        </div>
      </>
    )
  return <Shell user={user} onLogout={() => signOut(auth)} />
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light')
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('fab.theme', next)
    } catch {
      /* depolama kapalı olabilir */
    }
    setTheme(next)
  }
  return (
    <button
      type="button"
      className="btn ghost small icon-btn"
      onClick={toggle}
      title={theme === 'dark' ? 'Aydınlık tema' : 'Karanlık tema'}
      aria-label={theme === 'dark' ? 'Aydınlık temaya geç' : 'Karanlık temaya geç'}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  )
}

function Badge({ ok, unknown, label, title }) {
  const cls = unknown ? 'badge unknown' : ok ? 'badge ok' : 'badge bad'
  return (
    <span className={cls} title={title}>
      <span className="dot" />
      {label}
    </span>
  )
}

function Shell({ user, onLogout }) {
  const live = useLive(user.role)
  const rooms = roomsOf(user.role)
  const now = useNow()
  const alarm = useAlarm(live, rooms, now)
  const [tab, setTab] = useState(readTab)
  const isAdmin = user.role === 'admin'
  const visible = TABS.filter((t) => !t.admin || isAdmin)
  const active = visible.some((t) => t.id === tab) ? tab : 'dash'

  const choose = (id) => {
    setTab(id)
    try {
      localStorage.setItem('fab.tab', id)
    } catch {
      /* depolama kapalı olabilir */
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        <nav className="tabs">
          {visible.map((t) => (
            <button key={t.id} className={active === t.id ? 'tab on' : 'tab'} onClick={() => choose(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="status">
          <Badge ok={live.connected} label="Veritabanı" title="Tarayıcının Firebase bağlantısı" />
          <Badge
            ok={centralOnline(live, now)}
            unknown={!live.connected}
            label="Merkez"
            title="Merkez ESP (central-01) bağlantısı"
          />
          <span className="user">
            {user.email}
            {` (${ROLE_LABEL[user.role]})`}
          </span>
          <SoundToggle alarm={alarm} />
          <ThemeToggle />
          <button className="btn ghost small logout" onClick={onLogout}>
            Çıkış
          </button>
        </div>
      </header>
      <main className="content">
        <AlarmBanner live={live} rooms={rooms} now={now} alarm={alarm} />
        <ErrorBoundary key={active}>
          {!live.loaded ? (
            <div className="center muted">Veriler alınıyor…</div>
          ) : active === 'dash' ? (
            <Dashboard live={live} now={now} rooms={rooms} />
          ) : active === 'history' ? (
            <History rooms={rooms} isAdmin={isAdmin} live={live} now={now} />
          ) : (
            <Admin live={live} user={user} now={now} />
          )}
        </ErrorBoundary>
      </main>
    </div>
  )
}
