/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // 상대 경로: GitHub Pages·Vercel 어느 주소에 올려도 동작
  base: './',
  plugins: [react()],
  test: {
    environment: 'node',
  },
})
