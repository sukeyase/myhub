'use strict'

function locked() {
  return Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' })
}

function createPrivateMaintenance(managed) {
  let armed

  function arm(signal, revoke, assertAdmission = () => {}) {
    if (armed || signal.aborted) throw locked()
    const operation = { signal, revoke, assertAdmission, started: false }
    armed = operation
    return () => {
      if (armed === operation) armed = undefined
    }
  }

  async function begin() {
    const operation = armed
    if (!operation || operation.started || operation.signal.aborted) throw locked()
    operation.assertAdmission()
    operation.started = true
    operation.revoke()
    managed.revokeAll()
    await managed.drainImports()
    if (armed !== operation || operation.signal.aborted) throw locked()
    operation.assertAdmission()
    // The controller holds the lease until the IPC result is settled.
    return () => {}
  }

  return { arm, begin }
}

module.exports = { createPrivateMaintenance }
