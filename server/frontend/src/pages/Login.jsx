import { useEffect, useState } from 'react'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from '../firebase.js'
import { BrandFull, Eye, EyeOff } from '../icons.jsx'

const ERRORS = {
  'auth/invalid-credential': 'E-posta veya parola hatalı',
  'auth/invalid-email': 'E-posta adresi geçersiz',
  'auth/user-disabled': 'Bu hesap devre dışı',
  'auth/too-many-requests': 'Çok fazla hatalı deneme. Biraz bekleyip tekrar deneyin.',
  'auth/network-request-failed': 'İnternet bağlantısı yok',
}

export function readMode() {
  try {
    return localStorage.getItem('fab.mode') === 'admin' ? 'admin' : 'staff'
  } catch {
    return 'staff'
  }
}

export default function Login({ rejection }) {
  const [mode, setMode] = useState(readMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Parola doğru ama hesap bu girişe uygun değil (App.jsx oturumu kapatır): uyarıyı göster, formu yeniden aç.
  useEffect(() => {
    if (!rejection) return
    setError(rejection.text)
    setBusy(false)
  }, [rejection])

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      localStorage.setItem('fab.mode', mode)
    } catch {
      /* depolama kapalı olabilir */
    }
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password)
    } catch (err) {
      setError(ERRORS[err.code] || 'Giriş yapılamadı')
      setBusy(false)
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <BrandFull />
        <div className="seg login-seg" role="tablist">
          <button type="button" className={mode === 'staff' ? 'on' : ''} onClick={() => setMode('staff')}>
            Personel girişi
          </button>
          <button type="button" className={mode === 'admin' ? 'on' : ''} onClick={() => setMode('admin')}>
            Yönetici girişi
          </button>
        </div>
        <p className="muted">
          {mode === 'admin'
            ? 'Eşik, kart ve kullanıcı ayarları için yönetici hesabınızla girin.'
            : 'Boyacı ve kaynakçılar, kendi odalarını görmek için size verilen hesapla girin.'}
        </p>
        <label>
          E-posta
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus />
        </label>
        <label>
          Parola
          <span className="pw-field">
            <input
              type={showPw ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
            <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)}
              title={showPw ? 'Parolayı gizle' : 'Parolayı göster'} aria-label={showPw ? 'Parolayı gizle' : 'Parolayı göster'}>
              {showPw ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary" disabled={busy || !email || !password}>
          {busy ? 'Giriş yapılıyor…' : 'Giriş yap'}
        </button>
      </form>
    </div>
  )
}
