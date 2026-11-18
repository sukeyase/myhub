import { expect, it } from 'vitest'

const helper = require('./helpers/round23-visual-current-controlled-loader.cjs')

// Preserved from the mixed current-entry/compile test. The missing historical
// module must fail this assertion; current runner compilation is not a substitute.
it('loads the historical compile-only contract', () => {
  expect(helper.runCompileOnly()).toEqual({ compile: 'PASS', visualCheckIds: 15 })
})
