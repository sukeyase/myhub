'use strict'

const { canonicalResourceIdentity } = require('../database/resource-identity')

function denyAccess() {
  const error = new Error('LIBRARY_ACCESS_DENIED')
  error.code = 'LIBRARY_ACCESS_DENIED'
  throw error
}

function createLibraryAccessAuthority({ now = Date.now } = {}) {
  const contexts = new WeakMap()
  const references = new WeakMap()
  const generations = new Map()

  function generationOf(libraryId) {
    return generations.get(libraryId) ?? 0
  }

  function requireContext(context) {
    const state = contexts.get(context)
    if (!state || state.generation !== generationOf(state.libraryId) || now() >= state.expiresAt) denyAccess()
    return state
  }

  function createContext({ libraryId, capabilities, expiresAt, subject } = {}) {
    if (typeof libraryId !== 'string' || !libraryId.trim() ||
        !Array.isArray(capabilities) || !capabilities.length ||
        capabilities.some(capability => typeof capability !== 'string' || !capability.trim()) ||
        !Number.isFinite(expiresAt) || now() >= expiresAt) denyAccess()
    const generation = generationOf(libraryId)
    const context = Object.freeze({ libraryId, generation, expiresAt })
    contexts.set(context, { libraryId, generation, expiresAt, capabilities: new Set(capabilities), subject })
    return context
  }

  function createResourceRef(context, { libraryId, resourceType, resourceId } = {}) {
    const state = requireContext(context)
    const identity = canonicalResourceIdentity(resourceType)
    if ((libraryId !== undefined && libraryId !== state.libraryId) || !identity || typeof resourceId !== 'string' || !resourceId.trim()) denyAccess()
    const ref = Object.freeze({ libraryId: state.libraryId, resourceType: identity, resourceId })
    references.set(ref, state.generation)
    return ref
  }

  function assertContext(context, capability, subject) {
    const state = requireContext(context)
    if (state.subject !== subject || !state.capabilities.has(capability)) denyAccess()
    return context
  }

  function assertAccess(context, ref, capability, subject) {
    assertContext(context, capability, subject)
    if (references.get(ref) !== context.generation || ref.libraryId !== context.libraryId) denyAccess()
    return ref
  }

  async function deliver(context, ref, capability, produce, subject) {
    assertAccess(context, ref, capability, subject)
    try {
      return await produce(ref)
    } finally {
      assertAccess(context, ref, capability, subject)
    }
  }

  function invalidateLibrary(libraryId) {
    generations.set(libraryId, generationOf(libraryId) + 1)
  }

  function revokeContext(context) {
    contexts.delete(context)
  }

  return Object.freeze({ createContext, createResourceRef, assertContext, assertAccess, deliver, invalidateLibrary, revokeContext })
}

module.exports = { createLibraryAccessAuthority }
