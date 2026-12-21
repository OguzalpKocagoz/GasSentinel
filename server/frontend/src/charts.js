import {
  BarController,
  BarElement,
  Chart as ChartJS,
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  TimeScale,
  Tooltip,
} from 'chart.js'
import 'chartjs-adapter-date-fns'
import { tr } from 'date-fns/locale'

ChartJS.register(BarController, BarElement, CategoryScale, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Legend, Filler)
ChartJS.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue('--font') || 'system-ui'
ChartJS.defaults.color = '#8a909a'
ChartJS.defaults.borderColor = 'rgba(138,144,154,0.18)'

export const COLORS = {
  gas: '#3884ff',
  gasMax: 'rgba(59,130,246,0.35)',
  temp: '#e0803a',
  rh: '#14a38b',
  warn: '#d9a400',
  danger: '#dc3545',
}

export const timeScale = {
  type: 'time',
  adapters: { date: { locale: tr } },
  time: { tooltipFormat: 'dd.MM HH:mm:ss', displayFormats: { second: 'HH:mm:ss', minute: 'HH:mm', hour: 'HH:mm' } },
  ticks: { maxRotation: 0, autoSkipPadding: 16 },
}

/** Eşik çizgisi: aralığın başından sonuna yatay çizgi. */
export function thresholdLine(label, value, color, from, to) {
  return {
    label,
    data: [
      { x: from, y: value },
      { x: to, y: value },
    ],
    borderColor: color,
    borderDash: [6, 4],
    borderWidth: 1.5,
    pointRadius: 0,
    fill: false,
  }
}
