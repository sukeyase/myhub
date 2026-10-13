import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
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

const ownedUnmounts: Array<() => void> = []
let ownedReaders: ControlledReaders | undefined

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
    throw new Error(`Could not restore the owned ${String(key)} descriptor`)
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

  return {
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
}

function mountDialog() {
  const visible = ref(true)
  const confirm = vi.fn<(bookmarks: ParsedBookmark[]) => void>()
  const Host = defineComponent({
    setup() {
      return () => h(BookmarkImportDialog, {
        visible: visible.value,
        onClose: () => {
          visible.value = false
        },
        onConfirm: (bookmarks: ParsedBookmark[]) => confirm(bookmarks)
      })
    }
  })

  const root = document.createElement('div')
  document.body.appendChild(root)

  try {
    const wrapper = mount(Host, { attachTo: root })
    ownedUnmounts.push(() => {
      try {
        wrapper.unmount()
      } finally {
        root.remove()
      }
    })

    return {
      wrapper,
      root,
      confirm,
      async setVisible(value: boolean) {
        visible.value = value
        await nextTick()
      }
    }
  } catch (error) {
    root.remove()
    throw error
  }
}

function readerAt(readers: ControlledReaders, index: number): ControlledRead {
  const read = readers.reads[index]
  if (!read) {
    throw new Error(`Expected FileReader read ${index + 1} to have started`)
  }
  return read
}

async function dispatchFileChange(
  mounted: ReturnType<typeof mountDialog>,
  file: File
): Promise<void> {
  const inputWrapper = mounted.wrapper.get('input[type="file"]')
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

function displayedNames(mounted: ReturnType<typeof mountDialog>): string[] {
  return mounted.wrapper.findAll('.bookmark-import__bookmark-name').map((element) => element.text())
}

function selectedCount(mounted: ReturnType<typeof mountDialog>): string {
  return mounted.wrapper.get('.bookmark-import__count').text()
}

async function selectBookmark(mounted: ReturnType<typeof mountDialog>, index: number): Promise<void> {
  const checkbox = mounted.wrapper.findAll('.bookmark-import__bookmark-item input[type="checkbox"]')[index]
  if (!checkbox) {
    throw new Error(`Expected bookmark checkbox ${index + 1} to exist`)
  }
  await checkbox.setValue(true)
}

function bookmarkCheckboxIsChecked(mounted: ReturnType<typeof mountDialog>, index: number): boolean {
  const checkbox = mounted.wrapper.findAll('.bookmark-import__bookmark-item input[type="checkbox"]')[index]
  if (!checkbox) {
    throw new Error(`Expected bookmark checkbox ${index + 1} to exist`)
  }
  return (checkbox.element as HTMLInputElement).checked
}

function oneBookmarkHtml(name: string, url: string, addDate = ''): string {
  const addDateAttribute = addDate ? ` ADD_DATE="${addDate}"` : ''
  return `<!doctype html><html><body><DL><DT><A HREF="${url}"${addDateAttribute}>${name}</A></DT></DL></body></html>`
}

afterEach(async () => {
  const cleanupErrors: unknown[] = []

  try {
    await ownedReaders?.releasePendingAndDrain()
  } catch (error) {
    cleanupErrors.push(error)
  }

  for (const unmount of ownedUnmounts.splice(0).reverse()) {
    try {
      unmount()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  try {
    ownedReaders?.restoreSpy()
  } catch (error) {
    cleanupErrors.push(error)
  } finally {
    ownedReaders = undefined
  }

  if (cleanupErrors.length > 0) {
    throw cleanupErrors[0]
  }
})

describe('BookmarkImportDialog parse-session behavior', () => {
  it('keeps the newer selected import when a cancelled session finishes late', async () => {
    const readers = createControlledReaders()
    ownedReaders = readers
    const mounted = mountDialog()
    const htmlA = oneBookmarkHtml('Old import A', 'https://a.example.test/old')
    const htmlB = oneBookmarkHtml('New import B', 'https://b.example.test/current')

    await dispatchFileChange(mounted, new File([htmlA], 'old-a.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(1)
    expect(mounted.wrapper.get('.bookmark-import__loading-text').text()).toBe('正在解析书签文件...')

    await mounted.wrapper.get('button.bookmark-import__button--cancel').trigger('click')
    expect(mounted.wrapper.find('.bookmark-import-overlay').exists()).toBe(false)
    await mounted.setVisible(true)

    await dispatchFileChange(mounted, new File([htmlB], 'new-b.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(2)
    readerAt(readers, 1).load(htmlB)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['New import B'])
    expect(selectedCount(mounted)).toBe('0/1')
    await selectBookmark(mounted, 0)
    expect(selectedCount(mounted)).toBe('1/1')

    readerAt(readers, 0).load(htmlA)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['New import B'])
    expect(selectedCount(mounted)).toBe('1/1')
    expect(bookmarkCheckboxIsChecked(mounted, 0)).toBe(true)

    await mounted.wrapper.get('button.bookmark-import__button--confirm').trigger('click')
    expect(mounted.confirm).toHaveBeenCalledTimes(1)
    expect(mounted.confirm).toHaveBeenCalledWith([{
      name: 'New import B',
      url: 'https://b.example.test/current',
      tags: undefined,
      addDate: ''
    }])
  })

  it('does not let a late read error erase or replace a newer selectable import', async () => {
    const readers = createControlledReaders()
    ownedReaders = readers
    const mounted = mountDialog()
    const htmlA = oneBookmarkHtml('Failed old import A', 'https://a.example.test/failure')
    const htmlB = oneBookmarkHtml('Ready import B', 'https://b.example.test/ready')

    await dispatchFileChange(mounted, new File([htmlA], 'failed-a.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(1)
    await mounted.wrapper.get('button.bookmark-import__button--cancel').trigger('click')
    await mounted.setVisible(true)

    await dispatchFileChange(mounted, new File([htmlB], 'ready-b.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(2)
    readerAt(readers, 1).load(htmlB)
    await drainVue()
    await selectBookmark(mounted, 0)

    readerAt(readers, 0).fail()
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['Ready import B'])
    expect(selectedCount(mounted)).toBe('1/1')
    expect(mounted.wrapper.find('.bookmark-import__error').exists()).toBe(false)

    await mounted.wrapper.get('button.bookmark-import__button--confirm').trigger('click')
    expect(mounted.confirm).toHaveBeenCalledTimes(1)
    expect(mounted.confirm).toHaveBeenCalledWith([{
      name: 'Ready import B',
      url: 'https://b.example.test/ready',
      tags: undefined,
      addDate: ''
    }])
  })

  it('starts a clean upload session after the parent hides and reopens the dialog', async () => {
    const readers = createControlledReaders()
    ownedReaders = readers
    const mounted = mountDialog()
    const htmlA = oneBookmarkHtml('Previous preview A', 'https://a.example.test/preview')
    const htmlB = oneBookmarkHtml('Reopened import B', 'https://b.example.test/reopened')

    await dispatchFileChange(mounted, new File([htmlA], 'preview-a.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(1)
    readerAt(readers, 0).load(htmlA)
    await drainVue()
    await selectBookmark(mounted, 0)
    expect(selectedCount(mounted)).toBe('1/1')

    await mounted.setVisible(false)
    expect(mounted.wrapper.find('.bookmark-import-overlay').exists()).toBe(false)
    await mounted.setVisible(true)

    expect(mounted.wrapper.find('input[type="file"]').exists()).toBe(true)
    expect(mounted.wrapper.find('.bookmark-import__bookmark-item').exists()).toBe(false)

    await dispatchFileChange(mounted, new File([htmlB], 'reopened-b.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(2)
    readerAt(readers, 1).load(htmlB)
    await drainVue()
    expect(displayedNames(mounted)).toEqual(['Reopened import B'])
    await selectBookmark(mounted, 0)

    await mounted.wrapper.get('button.bookmark-import__button--cancel').trigger('click')
    expect(mounted.confirm).not.toHaveBeenCalled()
  })

  it('parses and deduplicates a normal bookmark file, confirms the exact selection, and keeps cancellation separate', async () => {
    const readers = createControlledReaders()
    ownedReaders = readers
    const mounted = mountDialog()
    const html = `<!doctype html><html><body><DL><DT><H3>Reading</H3><DL><DT><A HREF="https://docs.example.test/start" ADD_DATE="1700000000">Start guide</A></DT><DT><A HREF="https://docs.example.test/start" ADD_DATE="1800000000">Duplicate title</A></DT><DT><A HREF="https://notes.example.test/index" ADD_DATE="1900000000">Notes index</A></DT></DL></DT></DL></body></html>`

    await dispatchFileChange(mounted, new File([html], 'bookmarks.html', { type: 'text/html' }))
    expect(readers.reads).toHaveLength(1)
    readerAt(readers, 0).load(html)
    await drainVue()

    expect(displayedNames(mounted)).toEqual(['Start guide', 'Notes index'])
    expect(mounted.wrapper.findAll('.bookmark-import__bookmark-url').map((element) => element.text())).toEqual([
      'https://docs.example.test/start',
      'https://notes.example.test/index'
    ])
    expect(mounted.wrapper.findAll('.bookmark-import__tag').map((element) => element.text())).toEqual(['Reading', 'Reading'])

    const selectAll = mounted.wrapper.get('.bookmark-import__select-all input[type="checkbox"]')
    await selectAll.setValue(true)
    expect(selectedCount(mounted)).toBe('2/2')
    await selectAll.setValue(false)
    expect(selectedCount(mounted)).toBe('0/2')
    await selectBookmark(mounted, 0)
    expect(selectedCount(mounted)).toBe('1/2')

    const confirmButton = mounted.wrapper.get('button.bookmark-import__button--confirm')
    expect((confirmButton.element as HTMLButtonElement).disabled).toBe(false)
    await confirmButton.trigger('click')

    expect(mounted.confirm).toHaveBeenCalledTimes(1)
    expect(mounted.confirm).toHaveBeenCalledWith([{
      name: 'Start guide',
      url: 'https://docs.example.test/start',
      tags: ['Reading'],
      addDate: '1700000000'
    }])

    const cancellation = mountDialog()
    const cancellationHtml = oneBookmarkHtml('Cancel-only entry', 'https://cancel.example.test/item')
    await dispatchFileChange(
      cancellation,
      new File([cancellationHtml], 'cancel-control.html', { type: 'text/html' })
    )
    expect(readers.reads).toHaveLength(2)
    readerAt(readers, 1).load(cancellationHtml)
    await drainVue()
    await selectBookmark(cancellation, 0)
    await cancellation.wrapper.get('button.bookmark-import__button--cancel').trigger('click')

    expect(cancellation.confirm).not.toHaveBeenCalled()
    expect(mounted.confirm).toHaveBeenCalledTimes(1)
  })
})
