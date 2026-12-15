import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { appNamePlugin } from './app-name-plugin'

export default defineConfig(() => {
  return {
    plugins: [appNamePlugin(), react()],
    base: process.env.VITE_BASE ?? '/',
    envDir: path.resolve(__dirname, '..'),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  }
})
