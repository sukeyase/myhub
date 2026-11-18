/**
 * Create a detached plain JSON value for an openWith field.
 * JSON-compatible invalid choices are preserved; non-JSON values and cycles fail closed.
 */
export function cloneOpenWithJsonValue(value: unknown): unknown {
  const ancestors = new WeakSet<object>()
  const clone = (current: unknown): unknown => {
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return current
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('openWith must be JSON-compatible')
      return current
    }
    if (typeof current !== 'object') throw new TypeError('openWith must be JSON-compatible')
    if (ancestors.has(current)) throw new TypeError('openWith must not contain cycles')
    ancestors.add(current)
    try {
      if (Array.isArray(current)) {
        const keys = Reflect.ownKeys(current)
        if (keys.length !== current.length + 1 || keys.some(key => key !== 'length' &&
          (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= current.length))) {
          throw new TypeError('openWith must be JSON-compatible')
        }
        return current.map(entry => clone(entry))
      }
      const prototype = Object.getPrototypeOf(current)
      if (prototype !== Object.prototype && prototype !== null) throw new TypeError('openWith must be JSON-compatible')
      const keys = Reflect.ownKeys(current)
      if (keys.some(key => typeof key !== 'string')) throw new TypeError('openWith must be JSON-compatible')
      const entries = keys.map((key): [string, unknown] => [key as string, clone((current as Record<string, unknown>)[key as string])])
      return Object.fromEntries(entries)
    } finally {
      ancestors.delete(current)
    }
  }
  return clone(value)
}
