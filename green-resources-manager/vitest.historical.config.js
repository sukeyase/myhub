import { defineConfig, configDefaults } from 'vitest/config'
import base from './vite.config.js'
import layers from './scripts/test-layer-contract.cjs'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: layers.historical,
  },
})
