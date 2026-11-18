export interface ParsedBookmark {
  name: string
  url: string
  tags?: string[]
  addDate?: string
}

function bookmarkUrl(value: string | null): string | null {
  const candidate = value?.trim()
  if (!candidate || !/^https?:\/\//i.test(candidate) || /[\u0000-\u001f\u007f]/.test(candidate)) {
    return null
  }

  try {
    const url = new URL(candidate)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? candidate : null
  } catch {
    return null
  }
}

function folderTags(link: HTMLAnchorElement): string[] | undefined {
  const folders: string[] = []

  for (let list = link.closest('dl'); list; list = list.parentElement?.closest('dl') ?? null) {
    // In browser exports, the folder's heading immediately precedes its list.
    const heading = list.previousElementSibling
    if (heading?.localName !== 'h3' || heading.getAttribute('personal_toolbar_folder')) continue

    const label = heading.textContent?.trim()
    if (label && label !== '书签栏') folders.push(label)
  }

  return folders.length ? folders.reverse() : undefined
}

export function parseBookmarkFile(htmlContent: string): ParsedBookmark[] {
  try {
    const document = new DOMParser().parseFromString(htmlContent, 'text/html')
    const bookmarks: ParsedBookmark[] = []

    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const name = link.textContent?.trim() || link.innerText?.trim()
      const url = bookmarkUrl(link.getAttribute('href'))
      if (!name || !url) continue

      bookmarks.push({
        name,
        url,
        tags: folderTags(link),
        addDate: link.getAttribute('add_date') || ''
      })
    }

    return bookmarks
  } catch (error) {
    throw new Error('解析书签文件失败: ' + (error instanceof Error ? error.message : '未知错误'))
  }
}

function readBookmarkText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result)
      } else {
        reject(new Error('文件内容为空'))
      }
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsText(file, 'UTF-8')
  })
}

export async function parseBookmarkFromFile(file: File): Promise<ParsedBookmark[]> {
  return parseBookmarkFile(await readBookmarkText(file))
}

function bookmarkKey(value: string): string {
  try {
    const { protocol, hostname, pathname } = new URL(value)
    // Keep existing bookmark identity for established imports.
    return (protocol + '//' + hostname + pathname).toLowerCase().replace(/\/$/, '')
  } catch {
    return value.toLowerCase()
  }
}

export function deduplicateBookmarks(bookmarks: ParsedBookmark[]): ParsedBookmark[] {
  const seen = new Set<string>()
  return bookmarks.filter(bookmark => {
    const key = bookmarkKey(bookmark.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
