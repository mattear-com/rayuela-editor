/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Use root paths for Tauri, /app/ for web
const isTauri = process.env.TAURI_ENV_PLATFORM !== undefined

export default defineConfig({
    plugins: [react()],
    base: isTauri ? '/' : '/app/',
    server: {
        port: 5174,
    },
    build: {
        outDir: 'dist',
        // Include WASM files
        assetsInlineLimit: 0,
    },
    optimizeDeps: {
        exclude: ['rayuela_wasm']
    },
    test: {
        globals: true,
        environment: 'jsdom',
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    },
})
