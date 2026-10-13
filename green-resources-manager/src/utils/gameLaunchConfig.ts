import {
	INVALID_GAME_LAUNCH_CONFIG,
	type GameLaunchConfig,
	type GameLaunchConfigResult,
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

export function validateGameLaunchConfig(input: unknown): GameLaunchConfigResult {
	if (input === null || input === undefined) {
		return { ok: true, value: null }
	}

	try {
		const fields = readOwnDataFields(input, [
			'version',
			'mode',
			'toolId',
			'extraArgs',
			'workingDirectory',
		])
		if (!fields || fields.version !== 1) {
			return invalidResult()
		}

		const mode = fields.mode
		const extraArgs = readDenseStringArray(fields.extraArgs)
		const workingDirectory = readWorkingDirectory(fields.workingDirectory)
		if (!extraArgs || !workingDirectory) {
			return invalidResult()
		}

		if (mode === 'tool') {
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

		if (mode === 'direct' || mode === 'locale') {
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

		return invalidResult()
	} catch {
		return invalidResult()
	}
}
