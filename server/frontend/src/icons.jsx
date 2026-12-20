import iconLight from './assets/logo-icon-light.webp'
import iconDark from './assets/logo-icon-dark.webp'
import wordLight from './assets/logo-word-light.webp'
import wordDark from './assets/logo-word-dark.webp'
import fullLight from './assets/logo-full-light.webp'
import fullDark from './assets/logo-full-dark.webp'

// Panelde kullanılan küçük satır içi simgeler (ek paket gerektirmez).
const base = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

/** Logonun açık ve karanlık tema sürümleri; hangisinin görüneceğini styles.css seçer. */
const Themed = ({ light, dark, className, alt = '' }) => (
  <>
    <img className={`${className} on-light`} src={light} alt={alt} />
    <img className={`${className} on-dark`} src={dark} alt={alt} />
  </>
)

/** Üst bar: simge + yazı. */
export const Brand = () => (
  <div className="brand">
    <Themed className="brand-icon" light={iconLight} dark={iconDark} />
    <Themed className="brand-word" light={wordLight} dark={wordDark} alt="GasSentinel" />
  </div>
)

/** Giriş ekranı: logonun tamamı. */
export const BrandFull = () => <Themed className="brand-full" light={fullLight} dark={fullDark} alt="GasSentinel: Detect, Alert, Protect" />

export const Bell = (p) => (
  <svg {...base} {...p}>
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9ZM10 20a2.2 2.2 0 0 0 4 0" />
  </svg>
)

export const BellOff = (p) => (
  <svg {...base} {...p}>
    <path d="M8.2 4.4A6 6 0 0 1 18 9c0 2.4.4 4.1 1 5.3M16.5 16.5h-13S6 15 6 9c0-.7.1-1.3.3-1.9M10 20a2.2 2.2 0 0 0 4 0M3 3l18 18" />
  </svg>
)

export const Moon = (p) => (
  <svg {...base} {...p}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
  </svg>
)

export const Sun = (p) => (
  <svg {...base} {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)

export const Eye = (p) => (
  <svg {...base} {...p}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

export const EyeOff = (p) => (
  <svg {...base} {...p}>
    <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.6 3.5M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
  </svg>
)

export const Thermo = (p) => (
  <svg {...base} {...p}>
    <path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z" />
    <path d="M12 9v7" />
  </svg>
)

export const Drop = (p) => (
  <svg {...base} {...p}>
    <path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5Z" />
  </svg>
)

export const Users = (p) => (
  <svg {...base} {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 19.5c.6-3.2 2.9-5 5.5-5s4.9 1.8 5.5 5" />
    <path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 14.7c1.6.6 2.7 2.2 3 4.8" />
  </svg>
)

export const Signal = (p) => (
  <svg {...base} {...p}>
    <path d="M5 12.5a10 10 0 0 1 14 0M8 15.5a6 6 0 0 1 8 0" />
    <circle cx="12" cy="18.5" r="1" fill="currentColor" />
  </svg>
)

export const Chip = (p) => (
  <svg {...base} {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3" />
  </svg>
)

export const Card = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="5.5" width="18" height="13" rx="2" />
    <path d="M7 10h5M7 14h3" />
    <circle cx="16.5" cy="12" r="2" />
  </svg>
)

/** Fan: açıkken döner (hareket azaltma tercihinde durur). */
export const Fan = ({ spinning, ...p }) => (
  <svg {...base} {...p} className={`${p.className || ''} ${spinning ? 'spin' : ''}`}>
    <circle cx="12" cy="12" r="1.6" />
    <path d="M12 10.4c-.4-3 .4-6 3-6.4 2.2-.3 2.9 2.4 1 3.8-1.3 1-2.6 1.7-4 2.6Z" />
    <path d="M13.4 12.8c2.8 1.2 4.9 3.4 4 5.8-.8 2.1-3.5 1.3-3.7-1-.1-1.6 0-3.1-.3-4.8Z" />
    <path d="M10.6 12.8c-2.4 1.8-5.4 2.6-7 .6-1.4-1.7.6-3.7 2.7-2.6 1.5.7 2.8 1.5 4.3 2Z" />
  </svg>
)

/** Pencere: kanat açısı derece ile çizilir (0 = kapalı, 90 = tam açık). */
export const Window = ({ deg = 0, ...p }) => {
  const a = (Math.max(0, Math.min(90, deg)) * Math.PI) / 180
  const x = 5 + 14 * Math.cos(a)
  const y = 19 - 14 * Math.sin(a)
  return (
    <svg {...base} {...p}>
      <path d="M4 19.5h16" />
      <path d="M5 19 5 5" opacity=".35" />
      <path d={`M5 19 ${x.toFixed(1)} ${y.toFixed(1)}`} strokeWidth="2.4" />
    </svg>
  )
}
