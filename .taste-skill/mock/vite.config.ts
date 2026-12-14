// Preview build with the mock Supabase client. Run from the webapp root:
//   npx vite build --config .taste-skill/mock/vite.config.ts && npx vite preview --config .taste-skill/mock/vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

const root = path.resolve(__dirname, '../..')
const mock = path.resolve(__dirname, 'supabase.ts')
export default defineConfig({
  root,
  plugins: [
    react(), tailwindcss(),
    { name: 'mock-supabase', enforce: 'pre',
      async resolveId(src, importer) {
        if (importer && /\/supabase$/.test(src) && importer.includes('/src/')) return mock
        if (src === 'virtual:pwa-register') return '\0pwa'
      },
      load(id) { if (id === '\0pwa') return 'export const registerSW = () => {}' } },
  ],
  build: { outDir: path.resolve(__dirname, 'dist'), emptyOutDir: true },
  preview: { port: 4317, strictPort: true },
})
