const STORAGE_BINDING_FIELDS = [
  'version',
  'stableId',
  'identitySource',
  'identityReliable',
  'relativePath',
  'entryKind',
  'originalDriveLetter',
  'volumeLabelHint',
  'createdAt',
  'updatedAt',
]

export function cloneScalarStorageBinding(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const clone = {}
  for (const key of STORAGE_BINDING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const fieldValue = value[key]
    if (fieldValue === null || ['string', 'number', 'boolean'].includes(typeof fieldValue)) {
      clone[key] = fieldValue
    }
  }
  return Object.keys(clone).length > 0 ? clone : null
}

export function isSafeImageDataUrl(value) {
  return typeof value === 'string'
    && /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/]+={0,2}$/i.test(value.trim())
}
