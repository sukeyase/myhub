import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { guardStandardLogPipes } = require('../../electron/utils/standard-log-pipe')

const stream = (fd: number) => Object.assign(new EventEmitter(), { fd })
const brokenWrite = Object.assign(new Error('broken standard pipe'), { code: 'EPIPE', syscall: 'write' })

it('contains only broken writes on the expected standard log descriptors', () => {
  const stdout = stream(1)
  const stderr = stream(2)
  const unrelated = stream(7)
  guardStandardLogPipes({ stdout, stderr })
  guardStandardLogPipes({ stdout: unrelated, stderr })
  expect(stdout.listenerCount('error')).toBe(1)
  expect(stderr.listenerCount('error')).toBe(1)
  expect(() => stdout.emit('error', brokenWrite)).not.toThrow()
  expect(() => stderr.emit('error', brokenWrite)).not.toThrow()
  expect(() => unrelated.emit('error', brokenWrite)).toThrow(brokenWrite)
})

it.each([
  Object.assign(new Error('other write error'), { code: 'EIO', syscall: 'write' }),
  Object.assign(new Error('not a standard log write'), { code: 'EPIPE', syscall: 'read' }),
])('preserves handling of other errors, including once listeners', error => {
  const stdout = stream(1)
  const existing = vi.fn()
  stdout.once('error', existing)
  guardStandardLogPipes({ stdout })
  expect(() => stdout.emit('error', error)).not.toThrow()
  expect(existing).toHaveBeenCalledExactlyOnceWith(error)
  expect(() => stdout.emit('error', error)).toThrow(error)
})

it('continues to notify existing handlers about disconnected standard pipes', () => {
  const stderr = stream(2)
  const existing = vi.fn()
  stderr.on('error', existing)
  guardStandardLogPipes({ stderr })
  stderr.emit('error', brokenWrite)
  expect(existing).toHaveBeenCalledExactlyOnceWith(brokenWrite)
})
