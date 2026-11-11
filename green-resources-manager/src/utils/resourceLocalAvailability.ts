import { normalizeResourceType } from './resourceReference'

function extractResourceFieldValue(value: unknown): unknown {
	if (value !== null && typeof value === 'object' && 'value' in value) {
		return value.value
	}
	return value
}

/**
 * Returns whether a Website resource points to an HTTP(S) URL instead of a
 * local file. This classifies the path only; it never checks network reachability.
 */
export function isRemoteWebsiteResource(item: unknown): boolean {
	if (item === null || typeof item !== 'object') return false

	const resource = item as Record<string, unknown>
	const resourceType = normalizeResourceType(extractResourceFieldValue(resource.resourceType))
	if (resourceType !== 'website') return false

	const resourcePath = extractResourceFieldValue(resource.resourcePath)
	if (typeof resourcePath !== 'string' || resourcePath.trim() === '') return false

	try {
		const protocol = new URL(resourcePath.trim()).protocol
		return protocol === 'http:' || protocol === 'https:'
	} catch {
		return false
	}
}
