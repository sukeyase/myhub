import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectGameEngine } from '../utils/GameEngineDetector'

function bridge(listings: Record<string, readonly string[]>) {
  const listFiles = vi.fn(async (path: string) => ({
    success: Object.prototype.hasOwnProperty.call(listings, path),
    files: listings[path],
  }))
  vi.stubGlobal('electronAPI', { listFiles })
  return listFiles
}

afterEach(() => vi.unstubAllGlobals())

describe('game engine signatures', () => {
  it.each([
    ['demo.SWF', ['UnityPlayer.dll'], 'Flash/ActionScript'],
    ['demo.exe', ['demo_Data', 'world.pck'], 'Unity'],
    ['demo.exe', ['Example.uproject', 'world.pck'], 'Unreal Engine'],
    ['demo.exe', ['world.pck'], 'Godot'],
    ['demo.exe', ['first.rpgproject', 'second.rmmzproject'], 'RPG Maker MZ'],
    ['demo.exe', ['project.rpgproject'], 'RPG Maker MV'],
    ['demo.exe', ['project.rxproj', 'project.rvproj'], 'RPG Maker XP'],
    ['demo.exe', ['game.rgss2a'], 'RPG Maker VX'],
    ['demo.exe', ['game.rgss3a'], 'RPG Maker VX Ace'],
    ['demo.exe', ['Game.ini', 'RPG_RT.ldb', 'RPG_RT.lmt'], 'RPG Maker 2000/2003'],
    ['demo.exe', ['config.exe', 'data.wolf', 'data'], 'Wolf RPG'],
    ['demo.exe', ['data.dts', 'environment.evs', 'runtime.rts'], 'SRPG Studio'],
    ['demo.exe', ['game.unx'], 'GameMaker Studio'],
    ['demo.exe', ['story_tyrano_data.txt'], 'TyranoBuilder'],
    ['demo.exe', ['RenPy', 'Game'], "Ren'Py"],
    ['demo.exe', ['data.js', 'main.js'], 'Construct'],
    ['demo.exe', ['main.lua'], 'Love2D'],
    ['demo.exe', ['game.py', 'pygame'], 'Python/Pygame'],
    ['demo.exe', ['launcher.jar', 'data.xp3'], 'Java'],
    ['demo.exe', ['data.xp3'], 'Kirikiri / 吉里吉里'],
    ['demo.exe', ['startup.xml', 'scene.int'], 'CatSystem2'],
    ['demo.exe', ['01001.arc', '02001.arc', 'third.arc'], 'Ethornell (BGI)'],
    ['demo.exe', ['sprite.eri', 'sound.mio'], 'Entis'],
    ['demo.exe', ['0.txt', 'arc.nsa'], null],
  ] as const)('classifies %s with %j as %s', async (filename, entries, expected) => {
    const list = bridge({ '.': entries })
    expect(await detectGameEngine(filename)).toBe(expected)
    expect(list).toHaveBeenCalledWith('.')
  })

  it('preserves POSIX roots and the directory spelling returned by Electron', async () => {
    const list = bridge({
      '/': ['package.json', 'WWW', 'Resources'],
      '/WWW': ['JS'],
      '/WWW/JS': ['RPG_CORE.JS'],
      '/Resources': ['app.asar'],
    })
    expect(await detectGameEngine('/game.exe')).toBe('RPG Maker MV')
    expect(list.mock.calls.map(([path]) => path)).toEqual(['/', '/WWW', '/WWW/JS'])
  })

  it('uses the Windows drive root and shares a nested listing across signatures', async () => {
    const list = bridge({
      'D:\\': ['Config.exe', 'Data'],
      'D:\\Data': ['BakinPlayer.exe', 'BakinPlayer.exe.config'],
    })
    expect(await detectGameEngine('D:\\Game.exe')).toBe('RPG Developer Bakin')
    expect(list.mock.calls.map(([path]) => path)).toEqual(['D:\\', 'D:\\Data'])
  })

  it('detects packaged Electron without an unpacked package.json', async () => {
    const list = bridge({
      'C:/games/Example': ['Example.exe', 'resources'],
      'C:/games/Example/resources': ['app.asar'],
    })
    expect(await detectGameEngine('C:/games/Example/Example.exe')).toBe('Electron')
    expect(list).toHaveBeenCalledWith('C:/games/Example/resources')
  })

  it('continues with root signatures after a nested directory becomes unavailable', async () => {
    const list = bridge({ '/games/wolf': ['config.exe', 'Data', 'asset.xp3'] })
    expect(await detectGameEngine('/games/wolf/Game.exe')).toBe('Kirikiri / 吉里吉里')
    expect(list.mock.calls.map(([path]) => path)).toEqual(['/games/wolf', '/games/wolf/Data'])
  })
})
