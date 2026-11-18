const fs = require('node:fs/promises')
const path = require('node:path')

const STAT_BATCH_SIZE = 24

async function directoryBytes(directory, stats, ancestors) {
  // Windows junctions and symbolic links resolve to the same device/inode
  // when they lead back into the current branch.
  const identity = stats.ino === 0n ? await fs.realpath(directory) : stats.dev + ':' + stats.ino
  if (ancestors.has(identity)) return 0n

  ancestors.add(identity)
  try {
    const entries = await fs.readdir(directory)
    let total = 0n
    for (let offset = 0; offset < entries.length; offset += STAT_BATCH_SIZE) {
      const paths = entries.slice(offset, offset + STAT_BATCH_SIZE).map(entry => path.join(directory, entry))
      const sizes = await Promise.all(paths.map(entry => fs.stat(entry, { bigint: true })))
      for (const [index, stat] of sizes.entries()) {
        total += stat.isDirectory() ? await directoryBytes(paths[index], stat, ancestors) : stat.size
      }
    }
    return total
  } finally {
    ancestors.delete(identity)
  }
}

async function getFolderSize(target) {
  const stats = await fs.stat(target, { bigint: true })
  const folder = stats.isFile() ? path.dirname(target) : target
  const folderStats = folder === target ? stats : await fs.stat(folder, { bigint: true })
  const bytes = folderStats.isDirectory() ? await directoryBytes(folder, folderStats, new Set()) : folderStats.size
  return Number(bytes)
}

module.exports = { getFolderSize }
