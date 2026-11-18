import {
	INVALID_GAME_LAUNCH_CONFIG,
	type GameLaunchConfig,
	type GameLaunchConfigResult,
	type GameLaunchEntry,
	type GameLaunchEntryV3,
	type GameLaunchEntryV3Location,
	type GameLaunchWorkingDirectory,
} from '../types/gameLaunchConfig.ts'

type DataFields = Record<string, unknown>

function invalidResult(): GameLaunchConfigResult {
	return { ok: false, code: INVALID_GAME_LAUNCH_CONFIG }
}

function readOwnDataFields(
	input: unknown,
	allowedKeys: readonly string[],
): DataFields | null {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) {
		return null
	}
	if (Object.getPrototypeOf(input) !== Object.prototype) {
		return null
	}

	const keys = Reflect.ownKeys(input)
	if (keys.length > allowedKeys.length) {
		return null
	}

	const fields = Object.create(null) as DataFields
	for (const key of keys) {
		if (typeof key !== 'string' || !allowedKeys.includes(key)) {
			return null
		}

		const descriptor = Object.getOwnPropertyDescriptor(input, key)
		if (!descriptor || !('value' in descriptor) || descriptor.enumerable !== true) {
			return null
		}
		fields[key] = descriptor.value
	}

	return fields
}

function isNulFreeString(value: unknown): value is string {
	return typeof value === 'string' && !value.includes('\u0000')
}

function isNonBlankString(value: unknown): value is string {
	return isNulFreeString(value) && value.trim().length > 0
}

function readDenseStringArray(input: unknown): string[] | null {
	if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) {
		return null
	}

	const lengthDescriptor = Object.getOwnPropertyDescriptor(input, 'length')
	if (!lengthDescriptor || !('value' in lengthDescriptor)) {
		return null
	}
	const length = lengthDescriptor.value
	if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
		return null
	}

	const keys = Reflect.ownKeys(input)
	if (keys.length !== length + 1) {
		return null
	}

	const copied: string[] = []
	let expectedIndex = 0
	for (const key of keys) {
		if (key === 'length') {
			continue
		}
		if (typeof key !== 'string' || key !== String(expectedIndex)) {
			return null
		}

		const descriptor = Object.getOwnPropertyDescriptor(input, key)
		if (!descriptor || !('value' in descriptor) || descriptor.enumerable !== true) {
			return null
		}
		if (!isNulFreeString(descriptor.value)) {
			return null
		}

		copied.push(descriptor.value)
		expectedIndex += 1
	}

	return expectedIndex === length ? copied : null
}

function readWorkingDirectory(input: unknown): GameLaunchWorkingDirectory | null {
	const fields = readOwnDataFields(input, ['mode', 'path'])
	if (!fields) {
		return null
	}

	if (fields.mode === 'resource') {
		if (Object.keys(fields).length !== 1) {
			return null
		}
		return { mode: 'resource' }
	}

	if (fields.mode === 'custom') {
		const path = fields.path
		if (Object.keys(fields).length !== 2 || !isNonBlankString(path)) {
			return null
		}
		return { mode: 'custom', path }
	}

	return null
}

function isRelativeEntryPath(value: unknown): value is string {
	if (!isNonBlankString(value)) return false
	if (/^[a-zA-Z]:/.test(value)) return false
	if (value.startsWith('/') || value.startsWith('\\')) return false
	return true
}

function isAbsolutePath(value: unknown): value is string {
	return isNonBlankString(value) && (
		/^[a-zA-Z]:[\\/]/.test(value) ||
		/^\\\\[^\\/]+[\\/][^\\/]+/.test(value) ||
		value.startsWith('/')
	)
}

function readEntry(input: unknown): GameLaunchEntry | null {
	const fields = readOwnDataFields(input, ['kind', 'relativePath'])
	if (!fields || Object.keys(fields).length !== 2) return null
	if (fields.kind !== 'directory' && fields.kind !== 'xp3') return null
	if (!isRelativeEntryPath(fields.relativePath)) return null
	return { kind: fields.kind, relativePath: fields.relativePath }
}

function readEntryV3Location(input: unknown): GameLaunchEntryV3Location | null {
	const fields = readOwnDataFields(input, ['base', 'relativePath', 'path'])
	if (!fields) return null
	if (fields.base === 'resource-directory') {
		if (Object.keys(fields).length !== 2 || !isRelativeEntryPath(fields.relativePath)) return null
		return { base: 'resource-directory', relativePath: fields.relativePath }
	}
	if (fields.base === 'absolute') {
		if (Object.keys(fields).length !== 2 || !isAbsolutePath(fields.path)) return null
		return { base: 'absolute', path: fields.path }
	}
	return null
}

function readEntryV3(input: unknown): GameLaunchEntryV3 | null {
	const fields = readOwnDataFields(input, ['kind', 'location'])
	if (!fields || Object.keys(fields).length !== 2 ||
		(fields.kind !== 'file' && fields.kind !== 'directory')) return null
	const location = readEntryV3Location(fields.location)
	return location ? { kind: fields.kind, location } : null
}

export function validateGameLaunchConfig(input: unknown): GameLaunchConfigResult {
	if (input === null || input === undefined) {
		return { ok: true, value: null }
	}

	try {
		const fields = readOwnDataFields(input, [
			'version',
			'mode',
			'toolId',
			'entry',
			'extraArgs',
			'workingDirectory',
		])
		if (!fields) {
			return invalidResult()
		}

		const mode = fields.mode
		const extraArgs = readDenseStringArray(fields.extraArgs)
		const workingDirectory = readWorkingDirectory(fields.workingDirectory)
		if (!extraArgs || !workingDirectory) {
			return invalidResult()
		}

		if (fields.version === 1 && mode === 'tool') {
			const toolId = fields.toolId
			if (Object.keys(fields).length !== 5 || !isNonBlankString(toolId)) {
				return invalidResult()
			}
			return {
				ok: true,
				value: {
					version: 1,
					mode: 'tool',
					toolId,
					extraArgs,
					workingDirectory,
				},
			}
		}

		if (fields.version === 1 && (mode === 'direct' || mode === 'locale')) {
			if (Object.keys(fields).length !== 4) {
				return invalidResult()
			}
			return {
				ok: true,
				value: {
					version: 1,
					mode,
					extraArgs,
					workingDirectory,
				},
			}
		}

		if (fields.version === 2 && mode === 'tool') {
			const toolId = fields.toolId
			const entry = readEntry(fields.entry)
			if (
				Object.keys(fields).length !== 6 ||
				!isNonBlankString(toolId) ||
				!entry
			) {
				return invalidResult()
			}
			return {
				ok: true,
				value: {
					version: 2,
					mode: 'tool',
					toolId,
					entry,
					extraArgs,
					workingDirectory,
				},
			}
		}

		if (fields.version === 3 && mode === 'tool') {
			const toolId = fields.toolId
			const entry = fields.entry === null ? null : readEntryV3(fields.entry)
			if (
				Object.keys(fields).length !== 6 ||
				!isNonBlankString(toolId) ||
				(fields.entry !== null && !entry)
			) {
				return invalidResult()
			}
			return {
				ok: true,
				value: {
					version: 3,
					mode: 'tool',
					toolId,
					entry,
					extraArgs,
					workingDirectory,
				},
			}
		}

		return invalidResult()
	} catch {
		return invalidResult()
	}
}
