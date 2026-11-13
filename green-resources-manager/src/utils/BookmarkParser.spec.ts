import { describe, expect, it } from 'vitest'
import { deduplicateBookmarks, parseBookmarkFile } from './BookmarkParser'

describe('browser bookmark import', () => {
  it('keeps nested folders and timestamps from a Netscape-format export', () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
        <DL><p>
          <DT><H3>Archive</H3>
          <DL><p>
            <DT><H3>Reading</H3>
            <DL><p>
              <DT><A HREF="https://example.test/a?x=1&amp;y=2" ADD_DATE="1700000000">A &amp; B</A>
            </DL><p>
          </DL><p>
          <DT><A HREF="http://example.test/b">Other</A>
        </DL><p>
      </DL><p>`

    expect(parseBookmarkFile(html)).toEqual([
      { name: 'A & B', url: 'https://example.test/a?x=1&y=2', tags: ['Archive', 'Reading'], addDate: '1700000000' },
      { name: 'Other', url: 'http://example.test/b', addDate: '' }
    ])
  })

  it('imports openable web links and deduplicates by the existing bookmark identity', () => {
    const html = `
      <DL>
        <DT><A HREF="https://EXAMPLE.test/page/?first=1">First</A>
        <DT><A HREF="https://example.test:8080/PAGE#next">Duplicate</A>
        <DT><A HREF="http://example.test/page">Other protocol</A>
        <DT><A HREF="ftp://example.test/legacy">Unsupported</A>
        <DT><A HREF="javascript:alert(1)">Script</A>
        <DT><A HREF="/relative">Relative</A>
        <!-- <DT><A HREF="https://example.test/hidden">Comment</A> -->
      </DL>`

    const parsed = parseBookmarkFile(html)
    expect(parsed.map(bookmark => bookmark.name)).toEqual(['First', 'Duplicate', 'Other protocol'])
    expect(deduplicateBookmarks(parsed).map(bookmark => bookmark.name)).toEqual(['First', 'Other protocol'])
  })
})
