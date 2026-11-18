import type { FormField } from './FormField.ts'

interface ResourceFieldOptions<T> {
  defaultValue?: T
  saveable: boolean
  editType?: FormField
}

export class ResourceField<T = any> {
  value: T | undefined
  readonly defaultValue?: T
  readonly saveable: boolean
  readonly editType: FormField | null

  constructor({ defaultValue, saveable, editType }: ResourceFieldOptions<T>) {
    this.defaultValue = defaultValue
    this.value = defaultValue
    this.saveable = saveable ?? true
    this.editType = editType ?? null
  }
}
