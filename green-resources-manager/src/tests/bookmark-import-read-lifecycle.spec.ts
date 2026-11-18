import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import BookmarkImportDialog from '../components/BookmarkImportDialog.vue'
import type { ParsedBookmark } from '../utils/BookmarkParser.ts'

interface ControlledRead {
  readonly state: 'pending' | 'loaded' | 'failed'
  load: (html: string) => void
  fail: () => void
  restoreResultDescriptor: () => void
}

interface ControlledReaders {
  readonly reads: ControlledRead[]
  releasePendingAndDrain: () => Promise<void>
  restoreSpy: () => void
}

interface OwnedMount {
  root: HTMLDivElement
  wrapper?: ReturnType<typeof mount>
  didUnmount: boolean
  unmount: () => void
}

const ownedMounts: OwnedMount[] = []
const ownedReaders: ControlledReaders[] = []
const ownedCleanups: Array<() => void> = []

function restoreOwnDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor)
    return
  }

  if (!Reflect.deleteProperty(target, key)) {
    throw new Error('Could not restore the owned ' + String(key) + ' descriptor')
  }
}

function createControlledReaders(): ControlledReaders {
  const reads: ControlledRead[] = []
  const readAsTextSpy = vi.spyOn(FileReader.prototype, 'readAsText')

  readAsTextSpy.mockImplementation(function (this: FileReader, _file: Blob, _encoding?: string): void {
    const reader = this
    const originalResultDescriptor = Object.getOwnPropertyDescriptor(reader, 'result')
    let state: ControlledRead['state'] = 'pending'

    reads.push({
      get state() {
        return state
      },
      load(html: string) {
        if (state !== 'pending') {
          throw new Error('A controlled FileReader can settle only once')
        }

        state = 'loaded'
        Object.defineProperty(reader, 'result', {
          configurable: true,
          enumerable: originalResultDescriptor?.enumerable ?? false,
          get: () => html
        })
        reader.dispatchEvent(new Event('load'))
      },
      fail() {
        if (state !== 'pending') {
          return
        }

        state = 'failed'
        reader.dispatchEvent(new Event('error'))
      },
      restoreResultDescriptor() {
        restoreOwnDescriptor(reader, 'result', originalResultDescriptor)
      }
    })
  })

  const controller: ControlledReaders = {
    reads,
    async releasePendingAndDrain() {
      const cleanupErrors: unknown[] = []

      for (const read of reads) {
        try {
          read.fail()
        } catch (error) {
          cleanupErrors.push(error)
        }
      }

      try {
        await flushPromises()
        await nextTick()
      } catch (error) {
        cleanupErrors.push(error)
      }

      for (const read of reads) {
        try {
          read.restoreResultDescriptor()
        } catch (error) {
          cleanupErrors.push(error)
        }
      }

      if (cleanupErrors.length > 0) {
        throw cleanupErrors[0]
      }
    },
    restoreSpy() {
      readAsTextSpy.mockRestore()
    }
  }

  ownedReaders.push(controller)
  return controller
}

function mountDialog() {
  const visible = ref(true)
  const close = vi.fn()
  const confirm = vi.fn<(bookmarks: ParsedBookmark[]) => void>()
  const Host = defineComponent({
    setup() {
      return () => h(BookmarkImportDialog, {
        visible: visible.value,
        onClose: () => {
          close()
          visible.value = false
        },
        onConfirm: (bookmarks: ParsedBookmark[]) => confirm(bookmarks)
      })
    }
  })

  const root = document.createElement('div')
  const owned: OwnedMount = {
    root,
    didUnmount: false,
    unmount: () => {
      const wrapper = owned.wrapper
      try {
        if (wrapper && !owned.didUnmount) {
          owned.didUnmount = true
          wrapper.unmount()
        }
      } finally {
        root.remove()
      }
    }
  }
  ownedMounts.push(owned)
  document.body.appendChild(root)

  let wrapper: ReturnType<typeof mount> | undefined
  try {
    wrapper = mount(Host, { attachTo: root })
    owned.wrapper = wrapper
  } catch (error) {
    owned.unmount()
    throw error
  }

  if (!wrapper) {
    throw new Error('The dialog host did not mount')
  }

  return {
    wrapper,
    dom: new DOMWrapper(document.body),
    root,
    close,
    confirm,
    unmount: owned.unmount
  }
}

function observeDocumentListeners() {
  const addSpy = vi.spyOn(document, 'addEventListener')
  try {
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    ownedCleanups.push(() => addSpy.mockRestore())
    ownedCleanups.push(() => removeSpy.mockRestore())
    return { addSpy, removeSpy }
  } catch (error) {
    addSpy.mockRestore()
    throw error
  }
}

function captureWindowErrors(): Event[] {
  const errors: Event[] = []
  const onError = (event: Event) => {
    errors.push(event)
  }
  const onUnhandledRejection = (event: Event) => {
    errors.push(event)
    event.preventDefault()
  }

  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)
  ownedCleanups.push(() => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  })
  return errors
}

function readerAt(readers: ControlledReaders, index: number): ControlledRead {
  const read = readers.reads[index]
  if (!read) {
    throw new Error('Expected FileReader read ' + (index + 1) + ' to have started')
  }
  return read
}

async function dispatchFileChange(
  mounted: { dom: DOMWrapper<HTMLElement> },
  file: File
): Promise<void> {
  const inputWrapper = mounted.dom.get('input[type="file"]')
  const input = inputWrapper.element as HTMLInputElement
  const originalFilesDescriptor = Object.getOwnPropertyDescriptor(input, 'files')

  Object.defineProperty(input, 'files', {
    configurable: true,
    enumerable: originalFilesDescriptor?.enumerable ?? false,
    value: [file] as unknown as FileList
  })

  try {
    await inputWrapper.trigger('change')
  } finally {
    restoreOwnDescriptor(input, 'files', originalFilesDescriptor)
  }
}

async function drainVue(): Promise<void> {
  await flushPromises()
  await nextTick()
}

function displayedNames(mounted: { dom: DOMWrapper<HTMLElement> }): string[] {
  return mounted.dom.findAll('.bookmark-import__bookmark-name').map((element) => element.text())
}

function selectedCount(mounted: { dom: DOMWrapper<HTMLElement> }): string {
  return mounted.dom.get('.bookmark-import__count').text()
}

async function selectBookmark(
  mounted: { dom: DOMWrapper<HTMLElement> },
  index: number
): Promise<void> {
  const checkbox = mounted.dom.findAll('.bookmark-import__bookmark-item input[type="checkbox"]')[index]
  if (!checkbox) {
    throw new Error('Expected bookmark checkbox ' + (index + 1) + ' to exist')
  }
  await checkbox.setValue(true)
}

function bookmarkCheckboxIsChecked(
  mounted: { dom: DOMWrapper<HTMLElement> },
  index: number
): boolean {
  const checkbox = mounted.dom.findAll('.bookmark-import__bookmark-item input[type="checkbox"]')[index]
  if (!checkbox) {
    throw new Error('Expected bookmark checkbox ' + (index + 1) + ' to exist')
  }
  return (checkbox.element as HTMLInputElement).checked
}

function oneBookmarkHtml(name: string, url: string, addDate = ''): string {
  const addDateAttribute = addDate ? ' ADD_DATE="' + addDate + '"' : ''
  return '<!doctype html><html><body><DL><DT><A HREF="' + url + '"' + addDateAttribute + '>' +
    name + '</A></DT></DL></body></html>'
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []
  const mounts = ownedMounts.splice(0).reverse()
  const readers = ownedReaders.splice(0).reverse()
  const cleanups = ownedCleanups.splice(0).reverse()

  for (const mounted of mounts) {
    try {
      mounted.unmount()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  for (const readersForCase of readers) {
    try {
      await readersForCase.releasePendingAndDrain()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  for (const cleanup of cleanups) {
    try {
      cleanup()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  for (const readersForCase of readers) {
    try {
      readersForCase.restoreSpy()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  for (const mounted of mounts) {
    mounted.root.remove()
  }

  if (cleanupErrors.length > 0) {
    throw cleanupErrors[0]
  }
})

describe('BookmarkImportDialog read lifecycle behavior', () => {
  it('starts a new public reset session and ignores the earlier read success', async () => {
    const readers = createControlledReaders()
    const mounted = mountDialog()
    const htmlA = oneBookmarkHtml('Old read A', 'https://a.example.test/old')
    const htmlB = oneBookmarkHtml('Current read B', 'https://b.example.test/current')

    await dispatchFileChange(mounted, new File([htmlA], 'old-a.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(1)
    expect(mounted.dom.find('.bookmark-import__loading').exists()).toBe(true)

    mounted.wrapper.getComponent(BookmarkImportDialog).vm.reset()
    await drainVue()

    expect(mounted.dom.find('input[type="file"]').exists()).toBe(true)
    expect(mounted.dom.find('.bookmark-import__loading').exists()).toBe(false)
    expect(displayedNames(mounted)).toEqual([])

    await dispatchFileChange(mounted, new File([htmlB], 'current-b.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(2)
    readerAt(readers, 1).load(htmlB)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['Current read B'])
    expect(selectedCount(mounted)).toBe('0/1')
    await selectBookmark(mounted, 0)
    expect(selectedCount(mounted)).toBe('1/1')

    readerAt(readers, 0).load(htmlA)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['Current read B'])
    expect(selectedCount(mounted)).toBe('1/1')
    expect(bookmarkCheckboxIsChecked(mounted, 0)).toBe(true)

    await mounted.dom.get('button.bookmark-import__button--confirm').trigger('click')
    expect(mounted.confirm).toHaveBeenCalledTimes(1)
    expect(mounted.confirm).toHaveBeenCalledWith([{
      name: 'Current read B',
      url: 'https://b.example.test/current',
      tags: undefined,
      addDate: ''
    }])
    expect(readers.reads.map((read) => read.state)).toEqual(['loaded', 'loaded'])
  })

  it('ignores a late success after unmount and keeps Escape cleanup isolated to the next mount', async () => {
    const readers = createControlledReaders()
    const listeners = observeDocumentListeners()
    const addedBeforeMount = listeners.addSpy.mock.calls.length
    const removedBeforeUnmount = listeners.removeSpy.mock.calls.length
    const oldMount = mountDialog()
    await drainVue()
    const registration = listeners.addSpy.mock.calls
      .slice(addedBeforeMount)
      .find(([type]) => type === 'keydown')
    const ownKeydownListener = registration?.[1]
    if (!ownKeydownListener) {
      throw new Error('The mounted dialog did not register its keydown listener')
    }

    await dispatchFileChange(
      oldMount,
      new File([oneBookmarkHtml('Late success A', 'https://a.example.test/late')], 'late-a.html', {
        type: 'text/html'
      })
    )
    oldMount.unmount()

    const removedOwnListener = listeners.removeSpy.mock.calls
      .slice(removedBeforeUnmount)
      .some(([type, listener]) => type === 'keydown' && listener === ownKeydownListener)
    expect(removedOwnListener).toBe(true)

    const uncaughtEvents = captureWindowErrors()
    readerAt(readers, 0).load(oneBookmarkHtml('Late success A', 'https://a.example.test/late'))
    await drainVue()

    expect(oldMount.close).not.toHaveBeenCalled()
    expect(oldMount.confirm).not.toHaveBeenCalled()
    expect(uncaughtEvents).toEqual([])

    const opener = document.createElement('button')
    document.body.append(opener)
    ownedCleanups.push(() => opener.remove())
    opener.focus()
    const newMount = mountDialog()
    await drainVue()
    const upload = newMount.dom.get('button.bookmark-import__upload-button')
    expect(document.activeElement).toBe(upload.element)
    expect(opener.hasAttribute('inert')).toBe(true)
    await upload.trigger('keydown', { key: 'Escape' })
    await drainVue()
    expect(opener.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)

    expect(newMount.close).toHaveBeenCalledTimes(1)
    expect(newMount.confirm).not.toHaveBeenCalled()
    expect(newMount.dom.find('.bookmark-import-overlay').exists()).toBe(false)
    expect(oldMount.close).not.toHaveBeenCalled()
  })

  it('keeps a new instance intact when an unmounted instance later reports a read error', async () => {
    const readers = createControlledReaders()
    const oldMount = mountDialog()
    const oldHtml = oneBookmarkHtml('Expired A', 'https://a.example.test/expired')

    await dispatchFileChange(oldMount, new File([oldHtml], 'expired-a.html', { type: 'text/html' }))
    oldMount.unmount()

    const newMount = mountDialog()
    const htmlB = oneBookmarkHtml('Current B', 'https://b.example.test/current-b', '1700000000')
    await dispatchFileChange(newMount, new File([htmlB], 'current-b.html', { type: 'text/html' }))
    readerAt(readers, 1).load(htmlB)
    await drainVue()
    await selectBookmark(newMount, 0)

    readerAt(readers, 0).fail()
    await drainVue()

    expect(displayedNames(newMount)).toEqual(['Current B'])
    expect(selectedCount(newMount)).toBe('1/1')
    expect(bookmarkCheckboxIsChecked(newMount, 0)).toBe(true)
    expect(newMount.dom.find('.bookmark-import__error').exists()).toBe(false)
    expect(oldMount.close).not.toHaveBeenCalled()
    expect(oldMount.confirm).not.toHaveBeenCalled()
    expect(newMount.close).not.toHaveBeenCalled()

    await newMount.dom.get('button.bookmark-import__button--confirm').trigger('click')
    expect(newMount.confirm).toHaveBeenCalledTimes(1)
    expect(newMount.confirm).toHaveBeenCalledWith([{
      name: 'Current B',
      url: 'https://b.example.test/current-b',
      tags: undefined,
      addDate: '1700000000'
    }])
  })

  it('shows the current read error, retries through the visible input, and confirms recovered bookmarks', async () => {
    const readers = createControlledReaders()
    const mounted = mountDialog()

    await dispatchFileChange(
      mounted,
      new File([oneBookmarkHtml('Unreadable A', 'https://a.example.test/unreadable')], 'unreadable-a.html', {
        type: 'text/html'
      })
    )
    readerAt(readers, 0).fail()
    await drainVue()

    expect(mounted.dom.get('.bookmark-import__error-text').text()).toBe('读取文件失败')
    expect(displayedNames(mounted)).toEqual([])

    await mounted.dom.get('.bookmark-import__retry-button').trigger('click')
    await drainVue()
    expect(mounted.dom.find('input[type="file"]').exists()).toBe(true)
    expect(mounted.dom.find('.bookmark-import__error').exists()).toBe(false)

    const recoveredHtml = '<!doctype html><html><body><DL><DT><H3>Recovered</H3><DL>' +
      '<DT><A HREF="https://retry.example.test/start" ADD_DATE="1700000000">Recovered first</A></DT>' +
      '<DT><A HREF="https://retry.example.test/start" ADD_DATE="1800000000">Duplicate retry row</A></DT>' +
      '</DL></DT></DL></body></html>'
    await dispatchFileChange(
      mounted,
      new File([recoveredHtml], 'recovered.html', { type: 'text/html' })
    )
    readerAt(readers, 1).load(recoveredHtml)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['Recovered first'])
    expect(selectedCount(mounted)).toBe('0/1')
    await selectBookmark(mounted, 0)
    await mounted.dom.get('button.bookmark-import__button--confirm').trigger('click')
    expect(mounted.confirm).toHaveBeenCalledTimes(1)
    expect(mounted.confirm).toHaveBeenCalledWith([{
      name: 'Recovered first',
      url: 'https://retry.example.test/start',
      tags: ['Recovered'],
      addDate: '1700000000'
    }])

    const cancelledMount = mountDialog()
    const cancelledHtml = oneBookmarkHtml('Cancelled pending read', 'https://cancel.example.test/pending')
    await dispatchFileChange(
      cancelledMount,
      new File([cancelledHtml], 'cancelled.html', { type: 'text/html' })
    )
    await cancelledMount.dom.get('button.bookmark-import__button--cancel').trigger('click')
    await drainVue()
    readerAt(readers, 2).load(cancelledHtml)
    await drainVue()

    expect(cancelledMount.close).toHaveBeenCalledTimes(1)
    expect(cancelledMount.confirm).not.toHaveBeenCalled()
    expect(cancelledMount.dom.find('.bookmark-import-overlay').exists()).toBe(false)
    expect(readers.reads.map((read) => read.state)).toEqual(['failed', 'loaded', 'loaded'])
  })
})
