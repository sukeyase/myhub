import { defineConfig, configDefaults } from 'vitest/config'
import base from './vite.config.js'
import layers from './scripts/test-layer-contract.cjs'

console.info('[test:portable] NOT RUN: 6 historical-evidence specs and 5 Windows-native specs (4 restore, 1 Windows file-URL); see docs/testing-layers.md')
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: base.test.include,
    exclude: [...configDefaults.exclude, ...layers.historical, ...layers.windowsNative],
  },
})
