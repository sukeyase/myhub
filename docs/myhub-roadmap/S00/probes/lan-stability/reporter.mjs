import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

export default class RedactedLanReporter {
  onTestRunEnd(modules, errors, reason) {
    const counts = { passed: 0, failed: 0, skipped: 0, pending: 0 }
    for (const module of modules) {
      for (const test of module.children.allTests()) {
        const state = test.result().state
        counts[Object.hasOwn(counts, state) ? state : 'pending']++
      }
    }
    const rejected = errors.filter(error => error.type === 'Unhandled Rejection').length
    const result = {
      phase: 'result', modules: modules.length, ...counts,
      moduleErrors: modules.reduce((total, module) => total + module.errors().length, 0),
      rejected, otherUnhandled: errors.length - rejected,
      reason: ['passed', 'failed', 'interrupted'].includes(reason) ? reason : 'unknown',
    }
    appendFileSync(join(process.env.MYHUB_LAN_STABILITY_RUN, 'observations.jsonl'), JSON.stringify(result) + '\n')
  }
}
