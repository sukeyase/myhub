type ReadDirectory = (path: string) => Promise<{ success: boolean; files?: readonly unknown[] }>
type Signature = readonly [engine: string, matches: (entries: DirectoryEntries) => boolean]

function splitLaunchPath(path: string) {
  const posixAbsolute = path.startsWith('/') && !path.startsWith('//')
  const usesBackslash = !posixAbsolute && path.includes('\\')
  const lastSlash = usesBackslash
    ? Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    : path.lastIndexOf('/')
  const drive = /^[a-z]:/i.exec(path)?.[0]
  const filename = path.slice(lastSlash < 0 && drive ? drive.length : lastSlash + 1).toLowerCase()
  const separator = lastSlash >= 0 ? path.charAt(lastSlash) : usesBackslash ? '\\' : '/'
  let directory = lastSlash >= 0 ? path.slice(0, lastSlash) : drive ? drive + '.' : '.'
  if (lastSlash === 0 || (lastSlash === 2 && drive)) directory += separator
  return { directory, separator, filename }
}

class DirectoryEntries {
  private readonly names = new Map<string, string>()

  constructor(entries: readonly unknown[]) {
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry
        : entry && typeof entry === 'object' && 'name' in entry ? entry.name
        : null
      if (typeof name !== 'string' || !name) continue
      const original = name.replace(/\/+$/, '')
      this.names.set(original.toLowerCase(), original)
    }
  }

  has(...names: string[]): boolean {
    return names.every(name => this.names.has(name))
  }

  some(predicate: (name: string) => boolean): boolean {
    for (const name of this.names.keys()) {
      if (predicate(name)) return true
    }
    return false
  }

  matches(pattern: RegExp): boolean {
    return this.some(name => pattern.test(name))
  }

  count(pattern: RegExp): number {
    let count = 0
    for (const name of this.names.keys()) {
      if (pattern.test(name)) count++
    }
    return count
  }

  name(key: string): string | undefined {
    return this.names.get(key)
  }
}

const EARLY_SIGNATURES: readonly Signature[] = [
  ['Unreal Engine', files => files.matches(/engine|\.uproject$/)],
  ['Godot', files => files.matches(/godot|\.pck$/)],
  ['RPG Maker MZ', files => files.matches(/\.rmmzproject$/)],
  ['RPG Maker MV', files => files.matches(/\.rpgproject$/)],
]

const RPG_SIGNATURES: readonly Signature[] = [
  ['RPG Maker XP', files => files.matches(/\.(rxproj|rgssad)$/)],
  ['RPG Maker VX', files => files.matches(/\.(rvproj|rgss2a)$/)],
  ['RPG Maker VX Ace', files => files.matches(/\.(rvproj2|rgss3a)$/)],
  ['RPG Maker 2000/2003', files =>
    files.matches(/\.ini$/) && files.matches(/\.ldb$/) && files.matches(/\.lmt$/)],
]

const OTHER_SIGNATURES: readonly Signature[] = [
  ['GameMaker Studio', files => files.matches(/^(data\.win|game\.unx|options\.ini)$/)],
  ['TyranoBuilder', files => files.matches(/tyrano_?data/)],
  ["Ren'Py", files => files.has('game') && files.matches(/renpy/)],
  ['Construct', files => files.matches(/construct/) || files.has('data.js', 'main.js')],
  ['Love2D', files => files.has('main.lua')],
  ['Python/Pygame', files => files.matches(/\.py$/) && files.matches(/pygame/)],
  ['Java', files => files.matches(/\.jar$/)],
  ['Kirikiri / 吉里吉里', files => files.matches(/\.xp3$|krkr|kag/)],
  ['CatSystem2', files => files.has('cs2.exe') ||
    (files.matches(/^(startup\.xml|direct\.dat|key\.dat)$/) && files.matches(/\.int$/))],
  ['Ethornell (BGI)', files => files.has('bgi.exe') ||
    (files.has('bgi.gdb') && files.matches(/\.arc$/)) ||
    (files.count(/\.arc$/) >= 3 && files.matches(/^0[1-5]\d{3}\.arc$/))],
  ['Entis', files => files.matches(/\.noa$/) || (files.matches(/\.eri$/) && files.matches(/\.mio$/))],
]

function firstMatch(entries: DirectoryEntries, signatures: readonly Signature[]): string | null {
  return signatures.find(([, matches]) => matches(entries))?.[0] ?? null
}

function readGameDirectories(readDirectory: ReadDirectory, separator: string) {
  const listings = new Map<string, Promise<DirectoryEntries | null>>()

  function read(path: string): Promise<DirectoryEntries | null> {
    const existing = listings.get(path)
    if (existing) return existing
    const pending = (async () => {
      try {
        const result = await readDirectory(path)
        return result.success && Array.isArray(result.files) ? new DirectoryEntries(result.files) : null
      } catch {
        return null
      }
    })()
    listings.set(path, pending)
    return pending
  }

  function pathToChild(parent: string, entries: DirectoryEntries, key: string): string | null {
    const child = entries.name(key)
    if (!child) return null
    return parent.endsWith(separator) ? parent + child : parent + separator + child
  }

  async function readChild(parent: string, entries: DirectoryEntries, key: string): Promise<DirectoryEntries | null> {
    const child = pathToChild(parent, entries, key)
    return child === null ? null : read(child)
  }

  return { read, readChild, pathToChild }
}

export async function detectGameEngine(gamePath: string): Promise<string | null> {
  const api = globalThis.window?.electronAPI
  if (!api?.listFiles || typeof gamePath !== 'string' || !gamePath) return null

  const { directory, separator, filename } = splitLaunchPath(gamePath)
  if (!filename) return null
  const reader = readGameDirectories(path => api.listFiles(path), separator)
  const root = await reader.read(directory)
  if (!root) return null

  if (filename.endsWith('.swf')) return 'Flash/ActionScript'
  const executableStem = filename.replace(/\.[^.]*$/, '')
  const hasUnityData = executableStem && root.some(name => name.includes(executableStem) && name.includes('_data'))
  if (root.matches(/unityplayer\.dll/) || hasUnityData) return 'Unity'

  const early = firstMatch(root, EARLY_SIGNATURES)
  if (early) return early

  if (root.has('package.json')) {
    const wwwPath = reader.pathToChild(directory, root, 'www')
    if (wwwPath !== null) {
      const www = await reader.read(wwwPath)
      const scripts = www ? await reader.readChild(wwwPath, www, 'js') : null
      if (scripts?.matches(/rpg_core\.js/)) return 'RPG Maker MV'
    } else {
      const scripts = await reader.readChild(directory, root, 'js')
      if (scripts?.matches(/rmmz_core\.js/)) return 'RPG Maker MZ'
    }
  }

  const classicRpg = firstMatch(root, RPG_SIGNATURES)
  if (classicRpg) return classicRpg

  if (root.has('config.exe')) {
    if (root.has('data.wolf')) return 'Wolf RPG'
    const data = await reader.readChild(directory, root, 'data')
    if (data?.matches(/\.wolf$/)) return 'Wolf RPG'
  }
  if (root.has('data.dts', 'environment.evs', 'runtime.rts')) return 'SRPG Studio'
  if (root.has('data')) {
    const data = await reader.readChild(directory, root, 'data')
    if (data?.has('bakinplayer.exe', 'bakinplayer.exe.config')) return 'RPG Developer Bakin'
  }

  const other = firstMatch(root, OTHER_SIGNATURES)
  if (other) return other

  const resources = await reader.readChild(directory, root, 'resources')
  if (resources?.matches(/^(app|electron)\.asar$/)) return 'Electron'
  if (root.has('package.json') && !root.has('www') && resources?.matches(/\.asar$/)) return 'Electron'
  return null
}
