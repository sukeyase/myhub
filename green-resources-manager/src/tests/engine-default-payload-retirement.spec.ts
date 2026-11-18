import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FormField_SelectEngine } from '../configs/resources/base/FormField'

const expectedEngineNames = [
  "Unity",
  "Unreal Engine",
  "Godot",
  "CryEngine",
  "Source Engine",
  "Electron",
  "NW.js",
  "Tauri",
  "GameMaker Studio",
  "Defold",
  "Cocos2d",
  "Cocos Creator",
  "Phaser",
  "Love2D",
  "MonoGame",
  "XNA",
  "libGDX",
  "Bevy",
  "HaxeFlixel",
  "GDevelop",
  "Ren'Py",
  "TyranoBuilder",
  "TyranoScript",
  "Kirikiri / 吉里吉里",
  "Kirikiri Z",
  "CatSystem2",
  "Ethornell (BGI)",
  "Entis",
  "NScripter",
  "ONScripter",
  "Artemis Engine",
  "Visual Novel Maker",
  "MondayOFF VN Engine",
  "Unity + VN Framework",
  "Godot + VN Plugin",
  "RPG Maker 2000/2003",
  "RPG Maker XP",
  "Rpg Maker VX",
  "RPG Maker VX Ace",
  "RPG Maker MV",
  "RPG Maker MZ",
  "Wolf RPG",
  "SRPG Studio",
  "Pixel Game Maker MV",
  "RPG Developer Bakin",
  "Twine",
  "Ink",
  "Yarn Spinner",
  "Scratch",
  "Construct",
  "Clickteam Fusion",
  "Flash / ActionScript",
  "Java",
  "Python / Pygame",
  "C++ 自研引擎",
  "其他",
]

describe('legacy engine icon retirement', () => {
  it('keeps the generic fallback absent from source assets', () => {
    expect(existsSync(resolve('public/icon/engine/default.png'))).toBe(false)
  })

  it('preserves all engine labels with neutral metadata and no former image paths', () => {
    const options = new FormField_SelectEngine('engine').options
    expect(options.map(option => option.name)).toEqual(expectedEngineNames)
    expect(options.map(option => option.icon)).toEqual(expectedEngineNames.map(() => 'icon:software'))
    const component = readFileSync(resolve('src/components/common/EngineOptionIcon.vue'), 'utf8')
    expect(component).not.toContain('icon/engine/')
  })

  it('explicitly excludes legacy engine icons from desktop packaging', () => {
    const config = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
    expect(config.build.files).toContain('dist/**/*')
    expect(config.build.files).toContain('!dist/icon/engine/**/*')
  })
})
