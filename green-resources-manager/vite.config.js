/// <reference types="vitest" />
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@resources': resolve(__dirname, 'src/configs/resources')
    }
  },
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        pet: resolve(__dirname, 'pet.html'),
        'video-player': resolve(__dirname, 'public/html/video-player.html')
      },
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia'],
          'pdf-vendor': ['pdfjs-dist'],
          'epub-vendor': ['epubjs'],
          'prism-vendor': ['prismjs', 'prism-themes'],
          'ui-vendor': ['vue-json-pretty']
        }
      }
    }
  },
  publicDir: 'public',
  server: {
    port: 5173,
    host: '0.0.0.0',
    strictPort: false,
    open: false
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    include: ['src/**/*.{test,spec}.{js,ts,vue}'],
    // 稳定并行度：Codex 验收机实测，4 worker 可让严格性能测试（1万/5万/10万
    // 1000/3000/6000ms 预算）与既有 Vue 挂载测试（5s 超时）稳定共存——
    // 8 worker 下 PERF-03（10万）偶发超 6000ms 预算，4 worker 全量 0 failed。
    // 属测试基础设施配置（不改 package.json，不削弱任何测试断言）。
    maxWorkers: 4
  }
})
