import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import frame from 'frame-language/vite'

export default defineConfig({
  plugins: [frame(), react()]
})
