'use strict'

/**
 * Parses the complete argv array passed to a future restore bootstrap.
 * A recognized UUID is only an opaque routing identifier; this function does
 * not establish that a request exists, is authorized, or is ready to restore.
 */
function parseDatabaseRestoreLaunchRequest(argv) {
  const invalid = () => ({ ok: false, code: 'INVALID_RESTORE_ARGUMENTS' })

  try {
    if (!Array.isArray(argv) || Object.getPrototypeOf(argv) !== Array.prototype) {
      return invalid()
    }

    const lengthDescriptor = Reflect.getOwnPropertyDescriptor(argv, 'length')

    if (
      !lengthDescriptor ||
      !Object.prototype.hasOwnProperty.call(lengthDescriptor, 'value') ||
      lengthDescriptor.enumerable !== false ||
      typeof lengthDescriptor.value !== 'number' ||
      !Number.isSafeInteger(lengthDescriptor.value) ||
      lengthDescriptor.value < 0 ||
      lengthDescriptor.value > 256
    ) {
      return invalid()
    }

    const length = lengthDescriptor.value
    const ownKeys = Reflect.ownKeys(argv)
    if (ownKeys.length !== length + 1) return invalid()

    let hasLengthKey = false
    for (let keyIndex = 0; keyIndex < ownKeys.length; keyIndex += 1) {
      if (ownKeys[keyIndex] === 'length') {
        hasLengthKey = true
        break
      }
    }
    if (!hasLengthKey) return invalid()

    for (let index = 0; index < length; index += 1) {
      const expectedKey = String(index)
      let hasIndexKey = false

      for (let keyIndex = 0; keyIndex < ownKeys.length; keyIndex += 1) {
        if (ownKeys[keyIndex] === expectedKey) {
          hasIndexKey = true
          break
        }
      }

      if (!hasIndexKey) return invalid()
    }

    const values = new Array(length)
    let totalLength = 0

    for (let index = 0; index < length; index += 1) {
      const descriptor = Reflect.getOwnPropertyDescriptor(argv, String(index))

      if (
        !descriptor ||
        descriptor.enumerable !== true ||
        !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
        typeof descriptor.value !== 'string'
      ) {
        return invalid()
      }

      const value = descriptor.value
      if (value.length > 4096 || value.indexOf('\u0000') !== -1) return invalid()

      totalLength += value.length
      if (totalLength > 32768) return invalid()

      values[index] = value
    }

    const reservedPrefix = '--grm-restore'
    const requestPrefix = '--grm-restore-request='
    let reservedCount = 0
    let requestIndex = -1

    for (let index = 0; index < values.length; index += 1) {
      const candidate = values[index].trimStart()
      let matchesPrefix = candidate.length >= reservedPrefix.length

      for (
        let prefixIndex = 0;
        matchesPrefix && prefixIndex < reservedPrefix.length;
        prefixIndex += 1
      ) {
        const expectedCode = reservedPrefix.charCodeAt(prefixIndex)
        const actualCode = candidate.charCodeAt(prefixIndex)
        const isAsciiUppercase =
          expectedCode >= 97 &&
          expectedCode <= 122 &&
          actualCode === expectedCode - 32

        if (actualCode !== expectedCode && !isAsciiUppercase) {
          matchesPrefix = false
        }
      }

      if (matchesPrefix) {
        reservedCount += 1
        requestIndex = index
      }
    }

    if (reservedCount === 0) return { ok: true, mode: 'normal' }
    if (reservedCount !== 1) return invalid()

    const requestArgument = values[requestIndex]
    if (requestArgument.slice(0, requestPrefix.length) !== requestPrefix) {
      return invalid()
    }

    const requestId = requestArgument.slice(requestPrefix.length)
    if (requestId.length !== 36) return invalid()

    for (let index = 0; index < requestId.length; index += 1) {
      const code = requestId.charCodeAt(index)
      const isHyphenPosition =
        index === 8 || index === 13 || index === 18 || index === 23

      if (isHyphenPosition) {
        if (code !== 45) return invalid()
        continue
      }

      const isLowerHex = (code >= 48 && code <= 57) || (code >= 97 && code <= 102)
      if (!isLowerHex) return invalid()
    }

    if (requestId.charCodeAt(14) !== 52) return invalid()

    const variantCode = requestId.charCodeAt(19)
    if (
      variantCode !== 56 &&
      variantCode !== 57 &&
      variantCode !== 97 &&
      variantCode !== 98
    ) {
      return invalid()
    }

    return { ok: true, mode: 'restore-request', requestId }
  } catch {
    return invalid()
  }
}

module.exports = { parseDatabaseRestoreLaunchRequest }
