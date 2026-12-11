import { isSafeImageDataUrl } from './mediaCardSourceGuards'
import { unwrapField } from '../../utils/mediaCardPresentation'

const creditAliases = {
  actors: ['actors'],
  creator: ['creator', 'creatorName', 'creators', 'artist', 'artists', 'publisher', 'translator',
    'director', 'productionTeam', 'studio'],
  author: ['author', 'authors'],
  developer: ['developer', 'developers'],
  series: ['series'],
  tags: ['tags'],
} as const

export type EditorialCreatorField = keyof typeof creditAliases
export interface EditorialCreatorSelection {
  field: EditorialCreatorField
  name: string
}

interface EditorialCredit {
  name: string
  avatar?: string
}

function readCredit(value: unknown): EditorialCredit | null {
  const metadata = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
  const rawName = metadata ? unwrapField(metadata.name) : value
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  if (!name) return null

  const source = unwrapField(metadata?.avatar ?? metadata?.avatarUrl)
  // Avatars embedded in resource metadata may render inline raster data.
  // They do not read a new local path or contact an external host.
  const avatar = typeof source === 'string' && source.length <= 262144 && isSafeImageDataUrl(source)
    ? source.trim()
    : undefined
  return { name, avatar }
}

function creditEntries(item: object, field: EditorialCreatorField): EditorialCredit[] {
  const metadata = item as Record<string, unknown>
  return creditAliases[field].flatMap(alias => {
    const raw = unwrapField(metadata[alias])
    const entries = Array.isArray(raw) ? raw : [raw]
    return entries.map(readCredit).filter(entry => entry !== null)
  })
}

export function getEditorialCredit(item: object, category: string): EditorialCredit & { field: EditorialCreatorField | 'category' } {
  for (const field of Object.keys(creditAliases) as EditorialCreatorField[]) {
    const [credit] = creditEntries(item, field)
    if (credit) return { field, ...credit }
  }

  return { field: 'category', name: category }
}

export function matchesEditorialCreator(item: object, selection: EditorialCreatorSelection): boolean {
  const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase()
  const wanted = normalize(selection.name)
  return Boolean(wanted) && creditEntries(item, selection.field).some(({ name }) => normalize(name) === wanted)
}
