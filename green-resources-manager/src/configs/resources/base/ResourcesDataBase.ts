import { ResourceField } from './ResourceField.ts'
import { cloneOpenWithJsonValue } from '../../../utils/resourceOpenWithSerialization'
import { isRef } from 'vue'

export interface ResourceDisplayTexts {
  neverAccessed: string
  justAccessed: string
  accessAction: string
  yesterdayAccessed: string
}

/** Copy stored values without evaluating accessors or changing their validation shape. */
function cloneFieldValue(
  value: unknown,
  copies = new WeakMap<object, unknown>(),
  rejectAccessors = false,
): any {
  if (value === null || typeof value !== 'object') return value
  if (copies.has(value)) return copies.get(value)

  const prototype = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value
  const copy = Array.isArray(value) ? [] : Object.create(prototype)
  if (Array.isArray(value) && Object.getPrototypeOf(copy) !== prototype) {
    Object.setPrototypeOf(copy, prototype)
  }
  copies.set(value, copy)

  for (const key of Reflect.ownKeys(value)) {
    // Array length must be restored after its indexed properties, including holes.
    if (Array.isArray(value) && key === 'length') continue
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor) continue
    if ('value' in descriptor) {
      Object.defineProperty(copy, key, {
        ...descriptor,
        value: cloneFieldValue(descriptor.value, copies, rejectAccessors),
      })
    } else {
      if (rejectAccessors) throw new TypeError('openWith must be JSON-compatible')
      Object.defineProperty(copy, key, descriptor)
    }
  }
  if (Array.isArray(value)) {
    const length = Object.getOwnPropertyDescriptor(value, 'length')
    if (length) Object.defineProperty(copy, 'length', length)
  }
  return copy
}

function detachedFieldData(key: string, value: unknown): any {
  if (key === 'openWith') {
    return cloneOpenWithJsonValue(cloneFieldValue(value, new WeakMap(), true))
  }
  return cloneFieldValue(value)
}

/** Shared fields and persistence boundaries for each resource model. */
export abstract class BaseResources {
  id = new ResourceField<string>({ saveable: true })
  addedDate = new ResourceField<string>({ saveable: true })
  rating = new ResourceField<number>({ saveable: true })
  comment = new ResourceField<string>({ saveable: true })
  isFavorite = new ResourceField<boolean>({ saveable: true })
  storageBinding = new ResourceField<any>({ saveable: true, defaultValue: null })
  parentFolderId = new ResourceField<string | null>({ saveable: true, defaultValue: null })

  fileExists = new ResourceField<boolean>({ saveable: false })
  isArchive = new ResourceField<boolean>({ saveable: false })

  abstract name: ResourceField<string>
  abstract tags: ResourceField<string[]>
  abstract description: ResourceField<string>
  abstract resourcePath: ResourceField<string>
  abstract resourceType: ResourceField<string>
  abstract getSaveData(): any

  constructor() {
    this.id.value = this.generateId()
  }

  protected generateId(): string {
    return globalThis.crypto.randomUUID()
  }

  protected extractSaveableFields(): Record<string, any> {
    return BaseResources.getSaveableData(this)
  }

  /** Unwrap the outer field/ref chain; arrays and nested data remain intact. */
  static extractPrimitiveValue(value: any): any {
    const visited = new WeakSet<object>()
    let current = value
    while (current !== null && typeof current === 'object' && !Array.isArray(current)) {
      if (visited.has(current)) break
      visited.add(current)
      if (isRef(current)) {
        current = current.value
        continue
      }
      const descriptor = Object.getOwnPropertyDescriptor(current, 'value')
      if (!descriptor || !('value' in descriptor)) break
      // Read through the object so Vue records the field as a dependency.
      current = current.value
    }
    return current
  }

  static getSaveableData(resource: BaseResources): Record<string, any> {
    const data: Record<string, any> = {}
    for (const key of Object.getOwnPropertyNames(resource)) {
      const descriptor = Object.getOwnPropertyDescriptor(resource, key)
      if (!descriptor || !('value' in descriptor)) continue
      const field = descriptor.value
      if (!(field instanceof ResourceField) || field.saveable !== true) continue
      const value = field.value === undefined ? field.defaultValue : field.value
      Object.defineProperty(data, key, {
        value: detachedFieldData(key, value),
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
    return data
  }

  static fromJSON<T extends BaseResources>(this: new () => T, data: any): T {
    const resource = new this()
    if (data === null || typeof data !== 'object') return resource

    for (const key of Object.getOwnPropertyNames(resource)) {
      const fieldDescriptor = Object.getOwnPropertyDescriptor(resource, key)
      if (!fieldDescriptor || !('value' in fieldDescriptor)) continue
      const field = fieldDescriptor.value
      if (!(field instanceof ResourceField)) continue

      const inputDescriptor = Object.getOwnPropertyDescriptor(data, key)
      if (!inputDescriptor || !('value' in inputDescriptor)) continue
      let value = inputDescriptor.value
      if (value === null || value === undefined) continue
      if (key === 'openWith') {
        // A JSON choice may itself have a literal `value` key.
        if (value instanceof ResourceField) value = value.value
      } else {
        value = BaseResources.extractPrimitiveValue(value)
      }
      if (value === null || value === undefined) continue
      if (key === 'id' && value === '') continue

      if (key === 'parentFolderId') {
        field.value = typeof value === 'string' && value.trim().length > 0 ? value : null
      } else {
        field.value = detachedFieldData(key, value)
      }
    }
    return resource
  }

  static getDisplayTexts(): ResourceDisplayTexts {
    return {
      neverAccessed: '从未访问',
      justAccessed: '刚刚',
      accessAction: '访问',
      yesterdayAccessed: '昨天',
    }
  }

  static getDefaultIcon(): string {
    return './cover-placeholder.svg'
  }

  static getCardDisplayConfig(): any {
    return null
  }

  static getScrapableFieldKeys(): string[] {
    return []
  }

  static getActionHandlerName(): string | null {
    return (this as any).actionConfig?.handlerName ?? null
  }
}
