import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Geliştirme: `npm run dev` → http://localhost:5173, /api istekleri yerel backend'e (8000) gider.
// VITE_FIREBASE_* değerleri server/.env dosyasından okunur.
export default defineConfig({
  plugins: [react()],
  envDir: '..',
  server: {
    proxy: { '/api': 'http://localhost:8000' },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
})
