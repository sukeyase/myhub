import { defineConfig, configDefaults } from 'vitest/config'
import base from './vite.config.js'
import layers from './scripts/test-layer-contract.cjs'

if (process.platform !== 'win32') throw new Error('Windows-native layer NOT RUN: requires Windows; this is not a pass')
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: layers.windowsNative,
  },
})
