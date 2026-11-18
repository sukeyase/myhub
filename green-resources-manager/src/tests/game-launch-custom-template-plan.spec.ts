import { describe, expect, it } from 'vitest'
import type { ToolGameLaunchConfigV3 } from '../types/gameLaunchConfig'
import type { GameLaunchToolProfileCustomV3 } from '../types/gameLaunchTools'
import {
  buildCustomGameLaunchPlan,
  validateCustomLaunchTemplate,
} from '../utils/customGameLaunchPlan'

const PROFILE: GameLaunchToolProfileCustomV3 = {
  id: 'custom-self',
  label: 'Custom runner',
  kind: 'custom',
  executablePath: 'D:\\Tools\\Runner.exe',
  customLaunch: {
    version: 1,
    lifecycle: 'self',
    argv: [
      { kind: 'arg', parts: [{ kind: 'literal', value: '--resource-dir=' }, { kind: 'token', token: 'resourceDirectory' }] },
      { kind: 'extraArgs' },
      { kind: 'arg', parts: [{ kind: 'literal', value: '' }] },
      { kind: 'arg', parts: [{ kind: 'literal', value: '--entry=' }, { kind: 'token', token: 'entryFile' }] },
      { kind: 'arg', parts: [{ kind: 'token', token: 'entryDirectory' }] },
    ],
  },
}

function config(
  entry: ToolGameLaunchConfigV3['entry'],
  extraArgs: string[] = [],
  workingDirectory: ToolGameLaunchConfigV3['workingDirectory'] = { mode: 'resource' },
): ToolGameLaunchConfigV3 {
  return { version: 3, mode: 'tool', toolId: 'custom-self', entry, extraArgs, workingDirectory }
}

describe('custom game launch template planner', () => {
  it('uses a directory resource itself, resolves a file entry inside it and defaults cwd to the entry directory', () => {
    const result = buildCustomGameLaunchPlan({
      profile: PROFILE,
      config: config(
        { kind: 'file', location: { base: 'resource-directory', relativePath: 'rom.nsp' } },
        ['--named', 'contains spaces', ''],
      ),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })

    expect(result).toEqual({
      ok: true,
      lifecycle: 'self',
      executablePath: 'D:\\Tools\\Runner.exe',
      args: [
        '--resource-dir=C:\\Games\\Title',
        '--named',
        'contains spaces',
        '',
        '',
        '--entry=C:\\Games\\Title\\rom.nsp',
        'C:\\Games\\Title',
      ],
      cwd: 'C:\\Games\\Title',
      entryPath: 'C:\\Games\\Title\\rom.nsp',
      resourceDirectory: 'C:\\Games\\Title',
      resourceFile: null,
      entryFile: 'C:\\Games\\Title\\rom.nsp',
      entryDirectory: 'C:\\Games\\Title',
    })
  })

  it('uses the parent of a file resource and a directory entry as resource cwd', () => {
    const directoryEntryProfile: GameLaunchToolProfileCustomV3 = {
      ...PROFILE,
      customLaunch: {
        version: 1,
        lifecycle: 'self',
        argv: [
          { kind: 'arg', parts: [{ kind: 'token', token: 'resourceDirectory' }] },
          { kind: 'extraArgs' },
          { kind: 'arg', parts: [{ kind: 'token', token: 'entryDirectory' }] },
        ],
      },
    }
    const result = buildCustomGameLaunchPlan({
      profile: directoryEntryProfile,
      config: config({
        kind: 'directory',
        location: { base: 'resource-directory', relativePath: 'data' },
      }),
      resolvedResourcePath: 'C:\\Games\\Title\\game.rom',
      resourceKind: 'file',
    })

    expect(result).toEqual({
      ok: true,
      lifecycle: 'self',
      executablePath: 'D:\\Tools\\Runner.exe',
      args: [
        'C:\\Games\\Title',
        'C:\\Games\\Title\\data',
      ],
      cwd: 'C:\\Games\\Title\\data',
      entryPath: 'C:\\Games\\Title\\data',
      resourceDirectory: 'C:\\Games\\Title',
      resourceFile: 'C:\\Games\\Title\\game.rom',
      entryFile: null,
      entryDirectory: 'C:\\Games\\Title\\data',
    })
  })

  it('preserves absolute entry paths and literal unicode, spaces, quotes and extra arguments without shell parsing', () => {
    const customProfile: GameLaunchToolProfileCustomV3 = {
      ...PROFILE,
      customLaunch: {
        version: 1,
        lifecycle: 'self',
        argv: [
          { kind: 'arg', parts: [{ kind: 'literal', value: '--path=' }, { kind: 'token', token: 'entryFile' }] },
          { kind: 'arg', parts: [{ kind: 'literal', value: 'literal with spaces and "quotes"' }] },
          { kind: 'extraArgs' },
        ],
      },
    }
    const result = buildCustomGameLaunchPlan({
      profile: customProfile,
      config: config(
        { kind: 'file', location: { base: 'absolute', path: 'E:\\自定义 工具\\游戏入口\\boot.rom' } },
        ['--label', '中文 游戏', '"still literal"'],
        { mode: 'custom', path: 'F:\\工作 目录\\保持原样\\.' },
      ),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })

    expect(result).toEqual({
      ok: true,
      lifecycle: 'self',
      executablePath: 'D:\\Tools\\Runner.exe',
      args: [
        '--path=E:\\自定义 工具\\游戏入口\\boot.rom',
        'literal with spaces and "quotes"',
        '--label',
        '中文 游戏',
        '"still literal"',
      ],
      cwd: 'F:\\工作 目录\\保持原样\\.',
      entryPath: 'E:\\自定义 工具\\游戏入口\\boot.rom',
      resourceDirectory: 'C:\\Games\\Title',
      resourceFile: null,
      entryFile: 'E:\\自定义 工具\\游戏入口\\boot.rom',
      entryDirectory: 'E:\\自定义 工具\\游戏入口',
    })
  })

  it('allows null entry only when no entry token is used and returns null for unavailable paths', () => {
    const noEntryProfile: GameLaunchToolProfileCustomV3 = {
      ...PROFILE,
      customLaunch: {
        version: 1,
        lifecycle: 'self',
        argv: [
          { kind: 'arg', parts: [{ kind: 'token', token: 'resourceDirectory' }] },
          { kind: 'extraArgs' },
        ],
      },
    }
    const result = buildCustomGameLaunchPlan({
      profile: noEntryProfile,
      config: config(null),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })

    expect(result).toEqual({
      ok: true,
      lifecycle: 'self',
      executablePath: 'D:\\Tools\\Runner.exe',
      args: ['C:\\Games\\Title'],
      cwd: 'C:\\Games\\Title',
      entryPath: null,
      resourceDirectory: 'C:\\Games\\Title',
      resourceFile: null,
      entryFile: null,
      entryDirectory: null,
    })

    const requiresEntry = buildCustomGameLaunchPlan({
      profile: PROFILE,
      config: config(null),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })
    expect(requiresEntry).toEqual({ ok: false, code: 'GAME_LAUNCH_ENTRY_REQUIRED' })
  })

  it('rejects a file-only token for a directory resource and rejects programs that need implicit script handling', () => {
    const fileOnlyProfile: GameLaunchToolProfileCustomV3 = {
      ...PROFILE,
      customLaunch: {
        version: 1,
        lifecycle: 'self',
        argv: [
          { kind: 'arg', parts: [{ kind: 'token', token: 'resourceFile' }] },
          { kind: 'extraArgs' },
        ],
      },
    }
    expect(buildCustomGameLaunchPlan({
      profile: fileOnlyProfile,
      config: config(null),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })).toEqual({ ok: false, code: 'GAME_LAUNCH_ENTRY_INVALID' })

    expect(buildCustomGameLaunchPlan({
      profile: { ...PROFILE, executablePath: 'C:\\Tools\\launch.cmd' },
      config: config(null, []),
      resolvedResourcePath: 'C:\\Games\\Title',
      resourceKind: 'directory',
    })).toEqual({ ok: false, code: 'TOOL_PROGRAM_UNSUPPORTED' })
  })

  it('requires exactly one extraArgs insertion and rejects unsupported lifecycle values', () => {
    expect(validateCustomLaunchTemplate({
      version: 1,
      lifecycle: 'self',
      argv: [{ kind: 'arg', parts: [] }],
    })).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
    expect(validateCustomLaunchTemplate({
      version: 1,
      lifecycle: 'future-lifecycle',
      argv: [{ kind: 'extraArgs' }],
    })).toEqual({ ok: false, code: 'CUSTOM_MODE_UNSUPPORTED' })
  })

  it('preserves the child lifecycle in the shared execution plan', () => {
    const childProfile: GameLaunchToolProfileCustomV3 = {
      ...PROFILE,
      customLaunch: {
        version: 1,
        lifecycle: 'child',
        argv: [
          { kind: 'arg', parts: [{ kind: 'token', token: 'resourceDirectory' }] },
          { kind: 'extraArgs' },
        ],
      },
    }
    expect(validateCustomLaunchTemplate(childProfile.customLaunch)).toEqual({
      ok: true,
      value: childProfile.customLaunch,
    })
    expect(buildCustomGameLaunchPlan({
      profile: childProfile,
      config: config(null, ['--owned']),
      resolvedResourcePath: 'C:\\Games\\Title\\game.exe',
      resourceKind: 'file',
    })).toEqual({
      ok: true,
      lifecycle: 'child',
      executablePath: 'D:\\Tools\\Runner.exe',
      args: ['C:\\Games\\Title', '--owned'],
      cwd: 'C:\\Games\\Title',
      entryPath: null,
      resourceDirectory: 'C:\\Games\\Title',
      resourceFile: 'C:\\Games\\Title\\game.exe',
      entryFile: null,
      entryDirectory: null,
    })
  })
})
