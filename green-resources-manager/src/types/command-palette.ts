export type CommandPaletteEntryKind = 'page' | 'category' | 'recent' | 'resource'

export interface CommandPaletteEntry {
  kind: CommandPaletteEntryKind
  key: string
  title: string
  subtitle?: string
  icon: string
  payload: unknown
}
