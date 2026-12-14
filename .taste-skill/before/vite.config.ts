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
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Rice Soil Monitor',
        short_name: 'SoilMonitor',
        description: 'IoT rice field soil monitor and fertilizer decision support (DWSR)',
        theme_color: '#2F5D3A',
        background_color: '#F3EBDD',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // never cache Supabase API calls: always live data
        navigateFallbackDenylist: [/^\/rest/, /^\/auth/],
        runtimeCaching: [],
      },
    }),
  ],
  server: { host: true, port: 5173 },
})
