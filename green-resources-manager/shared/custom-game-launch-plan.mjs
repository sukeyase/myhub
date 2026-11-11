const INVALID_GAME_LAUNCH_TOOLS = 'INVALID_GAME_LAUNCH_TOOLS'
const INVALID_GAME_LAUNCH_CONFIG = 'INVALID_GAME_LAUNCH_CONFIG'
const ENTRY_REQUIRED = 'GAME_LAUNCH_ENTRY_REQUIRED'
const ENTRY_INVALID = 'GAME_LAUNCH_ENTRY_INVALID'

const ARG_TEMPLATE_KEYS = ['kind', 'parts']
const LITERAL_PART_KEYS = ['kind', 'value']
const TOKEN_PART_KEYS = ['kind', 'token']
const EXTRA_ARGS_KEYS = ['kind']
const CUSTOM_LAUNCH_KEYS = ['version', 'argv', 'lifecycle']
const ALLOWED_TOKENS = new Set([
  'resourceFile',
  'resourceDirectory',
  'entryFile',
  'entryDirectory',
])
const SCRIPT_EXTENSIONS = new Set([
  '.bat', '.cmd', '.ps1', '.sh', '.bash', '.zsh', '.fish',
  '.py', '.pyw', '.js', '.mjs', '.cjs', '.vbs', '.vbe', '.wsf', '.wsh', '.hta',
  '.rb', '.pl', '.php', '.jar', '.tjs', '.xp3', '.txt', '.dat',
])

function readExactDataFields(input, expectedKeys) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) return null
  const keys = Reflect.ownKeys(input)
  if (keys.length !== expectedKeys.length ||
      keys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))) return null

  const fields = Object.create(null)
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    if (!descriptor || !('value' in descriptor) || descriptor.enumerable !== true) return null
    fields[key] = descriptor.value
  }
  return fields
}

function readOwnDataField(input, key) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false }
  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) return { ok: false }
  const descriptor = Object.getOwnPropertyDescriptor(input, key)
  if (!descriptor) return { ok: true, found: false }
  if (!('value' in descriptor) || descriptor.enumerable !== true) return { ok: false }
  return { ok: true, found: true, value: descriptor.value }
}

function readDenseArray(input) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return null
  const lengthDescriptor = Object.getOwnPropertyDescriptor(input, 'length')
  if (!lengthDescriptor || !('value' in lengthDescriptor) ||
      !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0) return null
  const length = lengthDescriptor.value
  const keys = Reflect.ownKeys(input)
  if (keys.length !== length + 1 || !keys.includes('length')) return null

  const values = []
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index))
    if (!descriptor || !('value' in descriptor) || descriptor.enumerable !== true) return null
    values.push(descriptor.value)
  }
  return values
}

function isNulFreeString(value) {
  return typeof value === 'string' && !value.includes('\0')
}

function isNonBlankString(value) {
  return isNulFreeString(value) && value.trim().length > 0
}

function invalidTools() {
  return { ok: false, code: INVALID_GAME_LAUNCH_TOOLS }
}

function invalidConfig() {
  return { ok: false, code: INVALID_GAME_LAUNCH_CONFIG }
}

function isAbsolutePath(value) {
  if (typeof value !== 'string') return false
  return /^[a-zA-Z]:[\\/]/.test(value) ||
    /^\\\\[^\\/]+[\\/][^\\/]+/.test(value) ||
    value.startsWith('/')
}

function parseAbsolutePath(value) {
  if (typeof value !== 'string') return null

  const driveMatch = /^([a-zA-Z]:)[\\/]/.exec(value)
  if (driveMatch) {
    return {
      flavor: 'windows',
      root: `${driveMatch[1]}\\`,
      remainder: value.slice(driveMatch[0].length),
      separator: '\\',
    }
  }

  if (/^\\\\/.test(value)) {
    const normalized = value.replaceAll('/', '\\')
    const match = /^\\\\([^\\]+)\\([^\\]+)(?:\\|$)/.exec(normalized)
    if (!match) return null
    return {
      flavor: 'windows',
      root: `\\\\${match[1]}\\${match[2]}\\`,
      remainder: normalized.slice(match[0].length),
      separator: '\\',
    }
  }

  if (value.startsWith('/')) {
    return { flavor: 'posix', root: '/', remainder: value.slice(1), separator: '/' }
  }

  return null
}

function normalizeAbsolutePath(value) {
  const parsed = parseAbsolutePath(value)
  if (!parsed) return null
  const separatorPattern = parsed.flavor === 'windows' ? /[\\/]+/ : /\/+/
  const segments = []
  for (const segment of parsed.remainder.split(separatorPattern)) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0) segments.pop()
    } else {
      segments.push(segment)
    }
  }
  return segments.length ? `${parsed.root}${segments.join(parsed.separator)}` : parsed.root
}

function resolvePath(basePath, candidatePath) {
  if (!isNulFreeString(candidatePath) || !candidatePath.trim()) return null
  if (isAbsolutePath(candidatePath)) return normalizeAbsolutePath(candidatePath)

  const base = normalizeAbsolutePath(basePath)
  const parsed = base === null ? null : parseAbsolutePath(base)
  if (!parsed) return null

  const separatorPattern = parsed.flavor === 'windows' ? /[\\/]+/ : /\/+/
  const baseSegments = parsed.remainder.split(separatorPattern).filter(Boolean)
  const relativeSegments = candidatePath.split(separatorPattern)
  const segments = [...baseSegments]
  for (const segment of relativeSegments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0) segments.pop()
    } else {
      segments.push(segment)
    }
  }
  return segments.length ? `${parsed.root}${segments.join(parsed.separator)}` : parsed.root
}

function dirnamePath(value) {
  const normalized = normalizeAbsolutePath(value)
  const parsed = normalized === null ? null : parseAbsolutePath(normalized)
  if (!parsed) return null
  const separatorPattern = parsed.flavor === 'windows' ? /[\\/]+/ : /\/+/
  const segments = parsed.remainder.split(separatorPattern).filter(Boolean)
  if (segments.length === 0) return parsed.root
  segments.pop()
  return segments.length ? `${parsed.root}${segments.join(parsed.separator)}` : parsed.root
}

function validateArgTemplate(input) {
  const fields = readExactDataFields(input, ARG_TEMPLATE_KEYS)
  if (!fields || fields.kind !== 'arg') return null
  const rawParts = readDenseArray(fields.parts)
  if (!rawParts) return null
  const parts = []
  for (const rawPart of rawParts) {
    const partKind = readOwnDataField(rawPart, 'kind')
    if (!partKind.ok || !partKind.found) return null
    if (partKind.value === 'literal') {
      const literal = readExactDataFields(rawPart, LITERAL_PART_KEYS)
      if (!literal || !isNulFreeString(literal.value)) return null
      parts.push({ kind: 'literal', value: literal.value })
    } else if (partKind.value === 'token') {
      const token = readExactDataFields(rawPart, TOKEN_PART_KEYS)
      if (!token || !ALLOWED_TOKENS.has(token.token)) return null
      parts.push({ kind: 'token', token: token.token })
    } else {
      return null
    }
  }
  return { kind: 'arg', parts }
}

function validateTemplateArray(input) {
  const rawTemplates = readDenseArray(input)
  if (!rawTemplates) return null
  const argv = []
  let extraArgsSlots = 0
  for (const rawTemplate of rawTemplates) {
    const kind = readOwnDataField(rawTemplate, 'kind')
    if (!kind.ok || !kind.found) return null
    if (kind.value === 'extraArgs') {
      if (!readExactDataFields(rawTemplate, EXTRA_ARGS_KEYS)) return null
      extraArgsSlots += 1
      argv.push({ kind: 'extraArgs' })
    } else if (kind.value === 'arg') {
      const template = validateArgTemplate(rawTemplate)
      if (!template) return null
      argv.push(template)
    } else {
      return null
    }
  }
  return extraArgsSlots === 1 ? argv : null
}

/** Validate and deeply detach a version-one custom self-launch template. */
export function validateCustomLaunchTemplate(input) {
  try {
    const fields = readExactDataFields(input, CUSTOM_LAUNCH_KEYS)
    if (!fields || fields.version !== 1) return invalidTools()
    if (fields.lifecycle !== 'self' && fields.lifecycle !== 'child') {
      return typeof fields.lifecycle === 'string'
        ? { ok: false, code: 'CUSTOM_MODE_UNSUPPORTED' }
        : invalidTools()
    }
    const argv = validateTemplateArray(fields.argv)
    if (!argv) return invalidTools()
    return { ok: true, value: { version: 1, argv, lifecycle: fields.lifecycle } }
  } catch {
    return invalidTools()
  }
}

function validateConfigEntry(input) {
  if (input === null) return { ok: true, value: null }
  const entry = readExactDataFields(input, ['kind', 'location'])
  if (!entry || (entry.kind !== 'file' && entry.kind !== 'directory')) return null
  if (typeof entry.location !== 'object' || entry.location === null || Array.isArray(entry.location)) return null
  const baseDescriptor = Object.getOwnPropertyDescriptor(entry.location, 'base')
  if (!baseDescriptor || !('value' in baseDescriptor) || baseDescriptor.enumerable !== true) return null
  if (baseDescriptor.value === 'resource-directory') {
    const location = readExactDataFields(entry.location, ['base', 'relativePath'])
    if (!location || !isNonBlankString(location.relativePath) ||
        /^[a-zA-Z]:/.test(location.relativePath) || /^[\\/]/.test(location.relativePath)) return null
    return { ok: true, value: { kind: entry.kind, location: { base: 'resource-directory', relativePath: location.relativePath } } }
  }
  if (baseDescriptor.value === 'absolute') {
    const location = readExactDataFields(entry.location, ['base', 'path'])
    if (!location || !isNonBlankString(location.path) || !isAbsolutePath(location.path)) return null
    return { ok: true, value: { kind: entry.kind, location: { base: 'absolute', path: location.path } } }
  }
  return null
}

function readDenseStrings(input) {
  const values = readDenseArray(input)
  return values && values.every(isNulFreeString) ? [...values] : null
}

function isSupportedProgramPath(value) {
  if (!isNonBlankString(value) || !isAbsolutePath(value)) return false
  const finalSegment = value.split(/[\\/]/).pop() || ''
  const extensionIndex = finalSegment.lastIndexOf('.')
  const extension = extensionIndex < 0 ? '' : finalSegment.slice(extensionIndex).toLowerCase()
  return !SCRIPT_EXTENSIONS.has(extension)
}

function customPlanFailure(code) {
  return { ok: false, code }
}

/** Build the shared renderer-preview/main-execution plan without filesystem access. */
export function buildCustomGameLaunchPlan(input) {
  try {
    const request = readExactDataFields(input, ['profile', 'config', 'resolvedResourcePath', 'resourceKind'])
    if (!request) return invalidConfig()
    const rawProfile = request.profile
    const configFields = readExactDataFields(request.config, [
      'version', 'mode', 'toolId', 'entry', 'extraArgs', 'workingDirectory',
    ])
    const resourcePath = request.resolvedResourcePath
    const resourceKind = request.resourceKind

    const profileV1 = readExactDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath'])
    const profileV2 = readExactDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath', 'adapterId'])
    const profileWithTemplate = readExactDataFields(rawProfile, ['id', 'label', 'kind', 'executablePath', 'customLaunch'])
    const profile = profileV1 || profileV2 || profileWithTemplate
    if (!profile) return invalidTools()
    if (profile.kind !== 'custom') return customPlanFailure('TOOL_KIND_MISMATCH')
    if (!profileWithTemplate || profile.customLaunch == null) {
      return customPlanFailure('CUSTOM_TEMPLATE_REQUIRED')
    }
    const templateResult = validateCustomLaunchTemplate(profile.customLaunch)
    if (!templateResult.ok) return customPlanFailure(templateResult.code)

    if (!configFields || configFields.version !== 3 || configFields.mode !== 'tool' ||
        !isNonBlankString(configFields.toolId) || configFields.toolId !== profile.id) {
      return configFields && configFields.toolId !== profile.id
        ? customPlanFailure('GAME_LAUNCH_TOOL_NOT_FOUND')
        : invalidConfig()
    }
    const entryResult = validateConfigEntry(configFields.entry)
    const extraArgs = readDenseStrings(configFields.extraArgs)
    if (!entryResult || !entryResult.ok || !extraArgs) return invalidConfig()
    if (!isSupportedProgramPath(profile.executablePath)) {
      return customPlanFailure('TOOL_PROGRAM_UNSUPPORTED')
    }
    if (!isNulFreeString(resourcePath) || !isAbsolutePath(resourcePath) ||
        (resourceKind !== 'file' && resourceKind !== 'directory')) return invalidConfig()

    const resolvedResourcePath = normalizeAbsolutePath(resourcePath)
    if (!resolvedResourcePath) return invalidConfig()
    const resourceDirectory = resourceKind === 'directory'
      ? resolvedResourcePath
      : dirnamePath(resolvedResourcePath)
    const resourceFile = resourceKind === 'file' ? resolvedResourcePath : null
    if (!resourceDirectory) return invalidConfig()

    let entryPath = null
    let entryFile = null
    let entryDirectory = null
    const entry = entryResult.value
    if (entry) {
      entryPath = entry.location.base === 'absolute'
        ? normalizeAbsolutePath(entry.location.path)
        : resolvePath(resourceDirectory, entry.location.relativePath)
      if (!entryPath) return invalidConfig()
      if (entry.kind === 'file') {
        entryFile = entryPath
        entryDirectory = dirnamePath(entryPath)
      } else {
        entryDirectory = entryPath
      }
      if (!entryDirectory) return invalidConfig()
    }

    const workingDirectoryMode = readOwnDataField(configFields.workingDirectory, 'mode')
    const resourceWorkingDirectory = workingDirectoryMode.ok && workingDirectoryMode.found &&
      workingDirectoryMode.value === 'resource'
      ? readExactDataFields(configFields.workingDirectory, ['mode'])
      : null
    const customWorkingDirectory = workingDirectoryMode.ok && workingDirectoryMode.found &&
      workingDirectoryMode.value === 'custom'
      ? readExactDataFields(configFields.workingDirectory, ['mode', 'path'])
      : null
    const cwd = resourceWorkingDirectory
      ? (entryDirectory || resourceDirectory)
      : customWorkingDirectory && isNonBlankString(customWorkingDirectory.path) &&
        isAbsolutePath(customWorkingDirectory.path)
        ? customWorkingDirectory.path
        : null
    if (!cwd) return customPlanFailure('INVALID_GAME_LAUNCH_WORKING_DIRECTORY')

    const args = []
    for (const template of templateResult.value.argv) {
      if (template.kind === 'extraArgs') {
        args.push(...extraArgs)
        continue
      }
      let argument = ''
      for (const part of template.parts) {
        if (part.kind === 'literal') {
          argument += part.value
          continue
        }
        const tokenValue = part.token === 'resourceFile'
          ? resourceFile
          : part.token === 'resourceDirectory'
            ? resourceDirectory
            : part.token === 'entryFile'
              ? entryFile
              : entryDirectory
        if (tokenValue === null || tokenValue === undefined) {
          if (part.token === 'resourceFile') return customPlanFailure(ENTRY_INVALID)
          return customPlanFailure(entry ? ENTRY_INVALID : ENTRY_REQUIRED)
        }
        argument += tokenValue
      }
      args.push(argument)
    }

    return {
      ok: true,
      lifecycle: templateResult.value.lifecycle,
      executablePath: profile.executablePath,
      args,
      cwd,
      entryPath,
      resourceDirectory,
      resourceFile,
      entryFile,
      entryDirectory,
    }
  } catch {
    return invalidConfig()
  }
}
