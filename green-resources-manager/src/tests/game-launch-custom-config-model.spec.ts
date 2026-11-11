import { describe, expect, it } from 'vitest'
import {
  cloneGameLaunchToolProfile,
  cloneGameLaunchTools,
  createGameLaunchToolsV3Candidate,
  validateGameLaunchTools,
} from '../utils/gameLaunchTools'
import type {
  CustomGameLaunchV1,
  GameLaunchToolProfile,
  GameLaunchToolProfileCustomV3,
  GameLaunchTools,
  GameLaunchToolsV3,
} from '../types/gameLaunchTools'
import { validateGameLaunchConfig } from '../utils/gameLaunchConfig'

function requireV3Registry(value: GameLaunchTools | null): GameLaunchToolsV3 {
  if (!value || value.version !== 3) throw new Error('Expected a V3 game-tool registry')
  return value
}

function requireCustomProfile(profile: GameLaunchToolProfile): GameLaunchToolProfileCustomV3 {
  if (!('customLaunch' in profile)) throw new Error('Expected a saved custom launch template')
  return profile
}

function template(): CustomGameLaunchV1 {
  return {
    version: 1,
    lifecycle: 'self',
    argv: [
      { kind: 'arg', parts: [{ kind: 'literal', value: '--entry=' }, { kind: 'token', token: 'entryFile' }] },
      { kind: 'extraArgs' },
    ],
  }
}

const legacyCustomV1 = {
  id: 'old-custom',
  label: 'Old custom tool',
  kind: 'custom' as const,
  executablePath: 'D:\\Tools\\Runner.exe',
}

const legacyKrkrV2 = {
  id: 'old-krkr',
  label: 'KRKR tool',
  kind: 'krkr' as const,
  executablePath: 'D:\\Tools\\tvpwin64.exe',
  adapterId: 'krkrz-1.4.0r2' as const,
}

describe('custom game launch config model', () => {
  it('reads a mixed V3 registry without changing exact V1 and V2 profile shapes', () => {
    const input = {
      version: 3,
      profiles: [
        legacyCustomV1,
        legacyKrkrV2,
        {
          id: 'new-custom',
          label: 'Saved custom tool',
          kind: 'custom',
          executablePath: 'D:\\Tools\\Custom.exe',
          customLaunch: template(),
        },
      ],
    }

    const result = validateGameLaunchTools(input)

    expect(result.ok).toBe(true)
    if (result.ok === false) throw new Error('Expected valid game tools')
    const registry = requireV3Registry(result.value)
    expect(registry.profiles[0]).toEqual(legacyCustomV1)
    expect(Object.keys(registry.profiles[0]).sort()).toEqual(['executablePath', 'id', 'kind', 'label'])
    expect(registry.profiles[1]).toEqual(legacyKrkrV2)
    expect(Object.keys(registry.profiles[1]).sort()).toEqual(['adapterId', 'executablePath', 'id', 'kind', 'label'])
    expect(registry.profiles[2]).toEqual({
      id: 'new-custom',
      label: 'Saved custom tool',
      kind: 'custom',
      executablePath: 'D:\\Tools\\Custom.exe',
      customLaunch: template(),
    })
  })

  it('deeply detaches custom templates in validation and clone helpers', () => {
    const input = {
      version: 3,
      profiles: [{
        id: 'custom',
        label: 'Custom',
        kind: 'custom',
        executablePath: 'D:\\Tools\\Custom.exe',
        customLaunch: template(),
      }],
    }
    const validated = validateGameLaunchTools(input)
    const cloned = cloneGameLaunchTools(input)
    const profileClone = cloneGameLaunchToolProfile(input.profiles[0])

    expect(validated.ok && cloned.ok && profileClone.ok).toBe(true)
    if (validated.ok === false || cloned.ok === false || profileClone.ok === false) {
      throw new Error('Expected valid custom profile clones')
    }
    const validatedRegistry = requireV3Registry(validated.value)
    const clonedRegistry = requireV3Registry(cloned.value)
    const validatedProfile = requireCustomProfile(validatedRegistry.profiles[0])
    const registryCloneProfile = requireCustomProfile(clonedRegistry.profiles[0])
    const oneProfileClone = requireCustomProfile(profileClone.value)
    const validatedArg = validatedProfile.customLaunch.argv[0]
    const registryCloneArg = registryCloneProfile.customLaunch.argv[0]
    const oneProfileCloneArg = oneProfileClone.customLaunch.argv[0]
    if (validatedArg.kind !== 'arg' || registryCloneArg.kind !== 'arg' || oneProfileCloneArg.kind !== 'arg') {
      throw new Error('Expected a detached literal argument template')
    }
    const validatedPart = validatedArg.parts[0]
    const registryClonePart = registryCloneArg.parts[0]
    const oneProfileClonePart = oneProfileCloneArg.parts[0]
    if (validatedPart.kind !== 'literal' || registryClonePart.kind !== 'literal' || oneProfileClonePart.kind !== 'literal') {
      throw new Error('Expected independently cloned literal parts')
    }

    validatedPart.value = 'mutated validation'
    registryClonePart.value = 'mutated clone'
    oneProfileClonePart.value = 'mutated profile clone'

    expect(input.profiles[0].customLaunch.argv[0]).toEqual({
      kind: 'arg',
      parts: [
        { kind: 'literal', value: '--entry=' },
        { kind: 'token', token: 'entryFile' },
      ],
    })
  })

  it('upgrades an old custom profile only when the V3 candidate is explicitly saved', () => {
    const profiles = [legacyCustomV1, legacyKrkrV2]
    const candidate = createGameLaunchToolsV3Candidate(profiles, 'old-custom', template())

    expect(candidate?.version).toBe(3)
    expect(candidate?.profiles[0]).toEqual({ ...legacyCustomV1, customLaunch: template() })
    expect(candidate?.profiles[1]).toEqual(legacyKrkrV2)
    expect(Object.keys(candidate?.profiles[1] ?? {}).sort())
      .toEqual(['adapterId', 'executablePath', 'id', 'kind', 'label'])
    expect(legacyCustomV1).not.toHaveProperty('customLaunch')
  })

  it('keeps an empty V3 registry at version 3 and reports invalid clones explicitly', () => {
    expect(cloneGameLaunchTools({ version: 3, profiles: [] }))
      .toEqual({ ok: true, value: { version: 3, profiles: [] } })
    expect(cloneGameLaunchTools({ version: 3, profiles: [{ ...legacyCustomV1, extra: true }] }))
      .toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' })
  })

  it('accepts and clones child lifecycle while preserving rejection of unknown modes', () => {
    const childRegistry = {
      version: 3,
      profiles: [{
        ...legacyCustomV1,
        customLaunch: { ...template(), lifecycle: 'child' },
      }],
    }
    const validatedChild = validateGameLaunchTools(childRegistry)
    expect(validatedChild.ok).toBe(true)
    if (!validatedChild.ok) throw new Error('Expected the supported child lifecycle to validate')
    const validatedProfile = requireCustomProfile(requireV3Registry(validatedChild.value).profiles[0]!)
    expect(validatedProfile.customLaunch.lifecycle).toBe('child')

    const clonedChild = cloneGameLaunchTools(validatedChild.value)
    expect(clonedChild.ok).toBe(true)
    if (!clonedChild.ok) throw new Error('Expected the supported child lifecycle to clone')
    const clonedProfile = requireCustomProfile(requireV3Registry(clonedChild.value).profiles[0]!)
    expect(clonedProfile.customLaunch.lifecycle).toBe('child')

    const unknownMode = validateGameLaunchTools({
      version: 3,
      profiles: [{
        ...legacyCustomV1,
        customLaunch: { ...template(), lifecycle: 'future-mode' },
      }],
    })
    expect(unknownMode).toEqual({ ok: false, code: 'CUSTOM_MODE_UNSUPPORTED' })
  })

  it('validates V3 null, relative and absolute entries while preserving V1/V2 validation', () => {
    const common = { version: 3, mode: 'tool', toolId: 'custom', extraArgs: ['--mode', 'two words'] }
    expect(validateGameLaunchConfig({ ...common, entry: null, workingDirectory: { mode: 'resource' } }))
      .toEqual({ ok: true, value: { ...common, entry: null, workingDirectory: { mode: 'resource' } } })
    expect(validateGameLaunchConfig({
      ...common,
      entry: { kind: 'file', location: { base: 'resource-directory', relativePath: 'rom.nsp' } },
      workingDirectory: { mode: 'resource' },
    }).ok).toBe(true)
    expect(validateGameLaunchConfig({
      ...common,
      entry: { kind: 'directory', location: { base: 'absolute', path: 'D:\\素材 库\\入口' } },
      workingDirectory: { mode: 'custom', path: 'D:\\工作 目录' },
    }).ok).toBe(true)
    expect(validateGameLaunchConfig({
      ...common,
      entry: { kind: 'file', location: { base: 'resource-directory', relativePath: 'C:\\escape.rom' } },
      workingDirectory: { mode: 'resource' },
    })).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' })
    expect(validateGameLaunchConfig({
      ...common,
      entry: { kind: 'file', location: { base: 'absolute', path: 'D:\\素材\\invalid\u0000path.rom' } },
      workingDirectory: { mode: 'resource' },
    })).toEqual({ ok: false, code: 'INVALID_GAME_LAUNCH_CONFIG' })

    expect(validateGameLaunchConfig({
      version: 2,
      mode: 'tool',
      toolId: 'old-engine',
      entry: { kind: 'xp3', relativePath: 'data.xp3' },
      extraArgs: [],
      workingDirectory: { mode: 'resource' },
    }).ok).toBe(true)
  })
})
