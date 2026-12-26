import path from 'node:path'
import { fileURLToPath } from 'node:url'

const probe = path.dirname(fileURLToPath(import.meta.url))
const application = process.env.MYHUB_LAN_STABILITY_APP

if (process.env.MYHUB_LAN_STABILITY !== '1' || !process.env.MYHUB_LAN_STABILITY_RUN ||
    application !== process.cwd()) {
  throw new Error('BLOCKED: this probe requires its isolated launcher')
}

export default {
  root: application,
  cacheDir: path.join(process.env.MYHUB_LAN_STABILITY_RUN, 'vite-cache'),
  server: { hmr: false, fs: { allow: [application, probe] } },
  test: {
    include: [process.env.MYHUB_LAN_STABILITY_MODE === 'original-21'
      ? 'src/tests/only-original-21.spec.ts' : 'src/tests/lan-mobile-host.spec.ts'],
    setupFiles: [path.join(probe, 'setup.mjs')],
    reporters: [path.join(probe, 'reporter.mjs')],
    environment: 'node',
    globals: true,
    pool: 'threads',
    maxWorkers: 1,
    fileParallelism: false,
    retry: 0,
    watch: false,
  },
}
