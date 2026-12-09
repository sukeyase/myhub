// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const { parseAudioSidecar, readAudioSidecar } = nodeRequire('../../electron/services/audio-sidecar')

it('parses timed LRC and GB18030 rows and preserves plain transcript text', () => {
  expect(parseAudioSidecar(Buffer.from('[ar:Metadata]\n[01:01.230][00:03]Lyrics\n[xx]ignored'), '.lrc'))
    .toEqual([{ time: 3, text: 'Lyrics' }, { time: 61.23, text: 'Lyrics' }])
  expect(parseAudioSidecar(Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), '.txt')).toEqual([{ time: null, text: '中文' }])
  expect(parseAudioSidecar(Buffer.from('WEBVTT\n\n00:01.000 --> 00:02.000\n<b>Line</b>'), '.vtt'))
    .toEqual([{ time: 1, text: 'Line' }])
  expect(parseAudioSidecar(Buffer.from('1\n00:00:01,500 --> 00:00:02,000\nLine'), '.srt'))
    .toEqual([{ time: 1.5, text: 'Line' }])
})

it('checks authorization before reading, matches dot-delimited siblings and skips oversize files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-audio-sidecar-'))
  try {
    const source = join(directory, 'song.wav')
    writeFileSync(source, 'audio')
    writeFileSync(join(directory, 'song.lrc'), Buffer.alloc(512 * 1024 + 1))
    writeFileSync(join(directory, 'songbook.lrc'), '[00:01]Wrong stem')
    writeFileSync(join(directory, 'song.eng.txt'), 'Transcript')
    const denied = vi.fn().mockResolvedValue(false)
    expect(await readAudioSidecar(source, denied)).toEqual([])
    expect(denied).toHaveBeenCalled()
    expect(await readAudioSidecar(source)).toEqual([{ time: null, text: 'Transcript' }])
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
