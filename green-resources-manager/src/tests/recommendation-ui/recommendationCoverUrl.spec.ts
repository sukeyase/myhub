import { describe, expect, it } from 'vitest'
import { recommendationCoverUrl } from '../../utils/recommendationCoverUrl'

describe('recommendation cover source formatting (logical paths, not native filesystem verification)', () => {
  it.each([
    ['/covers/中文 #?100%.png', 'file:///covers/%E4%B8%AD%E6%96%87%20%23%3F100%25.png'],
    ['/covers/part:name#?.png', 'file:///covers/part%3Aname%23%3F.png'],
    ['/covers/back\\slash.png', 'file:///covers/back%5Cslash.png'],
    ['/covers/literal%20.png', 'file:///covers/literal%2520.png'],
    ['C:\\covers\\中文 #100%.png', 'file:///C:/covers/%E4%B8%AD%E6%96%87%20%23100%25.png'],
    ['d:/covers/a b.png', 'file:///d:/covers/a%20b.png'],
    ['\\\\server\\share\\中文 #100%.png', 'file://server/share/%E4%B8%AD%E6%96%87%20%23100%25.png'],
    ['//server/share/a #%.png', 'file://server/share/a%20%23%25.png'],
    ['covers/a #%.png', 'file:///covers/a%20%23%25.png'],
  ])('encodes raw path %s exactly', (source, expected) => {
    const result = recommendationCoverUrl(source)
    expect(result).toBe(expected)
    expect(new URL(result).search).toBe('')
    expect(new URL(result).hash).toBe('')
  })

  it.each([
    'file:///covers/a%20b.png?version=2#preview',
    'file://server/share/a%23b.png?version=2#preview',
    'https://example.test/a%20b.png?x=1&y=2#preview',
    'http://example.test/a.png?x=%23#preview',
    'data:image/png;base64,aGVsbG8=',
  ])('preserves accepted preformed URL bytes: %s', source => {
    expect(recommendationCoverUrl(source)).toBe(source)
  })

  it.each(['', 'archive:///x.zip#entry.png', 'javascript:alert(1)', 'ftp://host/image.png', 'blob:foo', 'C:relative.png', '\\\\server', '\\\\server\\', '\\\\bad#host\\share\\a.png', '\\\\user@host\\share\\a.png', '\\\\?\\C:\\cover.png', '/bad\uD800.png'])('fails closed for unsupported or malformed source %s', source => {
    expect(recommendationCoverUrl(source)).toBe('')
  })
})
