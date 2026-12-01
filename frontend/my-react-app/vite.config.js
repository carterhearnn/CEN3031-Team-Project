import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { dealDiscussionsPlugin } from './server/features/deal-discussions/index.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), dealDiscussionsPlugin()],
  // Deal details get a separate bundle and can load from a direct link.
  input: {
    main: fileURLToPath(new URL('./index.html', import.meta.url)),
    deal: fileURLToPath(new URL('./deal.html', import.meta.url)),
  },
  // The isolation check reads the manifest to see what each page actually loads.
  build: { manifest: true },
})
