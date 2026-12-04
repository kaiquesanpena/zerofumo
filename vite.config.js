import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'ZeroFumo',
        short_name: 'ZeroFumo',
        description: 'Controle de redução de cigarros, economia e apoio contra a fissura.',
        theme_color: '#09090b',
        background_color: '#09090b',
        display: 'standalone'
      }
    })
  ]
})