// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type AlertType = 'info' | 'success' | 'warning' | 'error'

const originalAlertDescriptor = Object.getOwnPropertyDescriptor(window, 'alert')
let alertService: typeof import('../utils/AlertService')['default']
let nativeAlert: ReturnType<typeof vi.fn>

beforeEach(async () => {
  vi.resetModules()
  alertService = (await import('../utils/AlertService')).default
  nativeAlert = vi.fn()
  Object.defineProperty(window, 'alert', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: nativeAlert,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  if (originalAlertDescriptor) {
    Object.defineProperty(window, 'alert', originalAlertDescriptor)
  } else {
    Reflect.deleteProperty(window, 'alert')
  }
})

describe('AlertService public API contract', () => {
  it('falls back from a fresh show(string) call to one native alert', async () => {
    await alertService.show('string fallback')

    expect(nativeAlert).toHaveBeenCalledTimes(1)
    expect(nativeAlert).toHaveBeenCalledWith('string fallback')
  })

  it('falls back from show(options) using only options.message', async () => {
    await alertService.show({
      title: 'Ignored native title',
      message: 'options fallback message',
      type: 'error',
    })

    expect(nativeAlert).toHaveBeenCalledTimes(1)
    expect(nativeAlert).toHaveBeenCalledWith('options fallback message')
  })

  it('uses the same native fallback through the alert alias', async () => {
    await alertService.alert('alias fallback')

    expect(nativeAlert).toHaveBeenCalledTimes(1)
    expect(nativeAlert).toHaveBeenCalledWith('alias fallback')
  })

  it('passes host arguments and its close callback without invoking native alert', async () => {
    let closeAlert: (() => void) | undefined
    const showAlert = vi.fn(
      (_title: string, _message: string, _type: AlertType, closed: () => void) => {
        closeAlert = closed
      },
    )
    alertService.init({ showAlert })

    const pending = alertService.show({
      title: '自定义标题',
      message: 'host message',
      type: 'warning',
    })

    expect(showAlert).toHaveBeenCalledTimes(1)
    expect(showAlert.mock.calls[0][0]).toBe('自定义标题')
    expect(showAlert.mock.calls[0][1]).toBe('host message')
    expect(showAlert.mock.calls[0][2]).toBe('warning')
    expect(typeof showAlert.mock.calls[0][3]).toBe('function')
    expect(nativeAlert).not.toHaveBeenCalled()

    if (!closeAlert) {
      throw new Error('AlertService did not provide a close callback')
    }
    closeAlert()
    await expect(pending).resolves.toBeUndefined()
  })

  it('uses the four wrapper default titles and types', async () => {
    const showAlert = vi.fn(
      (_title: string, _message: string, _type: AlertType, closed: () => void) => {
        closed()
      },
    )
    alertService.init({ showAlert })

    await alertService.info('info body')
    await alertService.success('success body')
    await alertService.warning('warning body')
    await alertService.error('error body')

    expect(showAlert).toHaveBeenCalledTimes(4)
    expect(showAlert).toHaveBeenNthCalledWith(1, '提示', 'info body', 'info', expect.any(Function))
    expect(showAlert).toHaveBeenNthCalledWith(2, '成功', 'success body', 'success', expect.any(Function))
    expect(showAlert).toHaveBeenNthCalledWith(3, '警告', 'warning body', 'warning', expect.any(Function))
    expect(showAlert).toHaveBeenNthCalledWith(4, '错误', 'error body', 'error', expect.any(Function))
    expect(nativeAlert).not.toHaveBeenCalled()
  })

  it('reports false before initialization', () => {
    expect(alertService.checkInitialized()).toBe(false)
  })

  it('reports true after initialization with a usable host', () => {
    alertService.init({ showAlert: vi.fn() })

    expect(alertService.checkInitialized()).toBe(true)
  })
})
