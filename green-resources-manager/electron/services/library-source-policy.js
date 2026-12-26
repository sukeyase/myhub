const nodePath = require('node:path')
const { promises: fileSystem } = require('node:fs')
const { isPrivatePathLexical } = require('../private/ordinary-boundary')

const decision = (disposition, traversable, allowsAggregate = false) => ({
  disposition,
  contentRating: disposition === 'general' ? 'general' : 'unknown',
  traversable,
  allowsAggregate,
})

function pathTools(platform) {
  const windows = platform === 'win32'
  const paths = windows ? nodePath.win32 : nodePath.posix
  const normalize = value => {
    if (typeof value !== 'string' || value.includes('\0')) return null
    if (windows && !(/^[a-z]:[\\/]/i.test(value) || /^[/\\]{2}[^/\\?.]+[/\\][^/\\]+/.test(value))) return null
    if (windows && value.slice(2).includes(':')) return null
    if (!paths.isAbsolute(value)) return null
    const normalized = paths.resolve(value)
    return windows ? normalized.toLowerCase() : normalized
  }
  const contains = (parent, child) => {
    const relative = paths.relative(parent, child)
    return relative === '' || (relative !== '..' && !relative.startsWith('..' + paths.sep) && !paths.isAbsolute(relative))
  }
  return { normalize, contains, dirname: paths.dirname, root: value => paths.parse(value).root }
}

function compileRules(rules, tools) {
  if (!Array.isArray(rules)) throw new TypeError('Invalid source rules')
  return rules.map(rule => {
    const normalized = tools.normalize(rule?.path)
    if (!normalized || !['general', 'protected'].includes(rule.mode)) throw new TypeError('Invalid source rule')
    return { ...rule, normalized }
  })
}

function classify(paths, rules, tools) {
  const protectedRules = rules.filter(rule => rule.mode === 'protected')
  if (protectedRules.some(rule => paths.some(candidate => tools.contains(rule.normalized, candidate)))) {
    return decision('protected', false)
  }
  const allowsAggregate = !protectedRules.some(rule => paths.some(candidate => tools.contains(candidate, rule.normalized)))
  const general = paths.every(candidate => rules.some(rule => rule.mode === 'general' && tools.contains(rule.normalized, candidate)))
  return decision(general ? 'general' : 'review', true, allowsAggregate)
}

function evaluateSourcePath(input, rules, { platform = process.platform, resolvedPath = input } = {}) {
  const tools = pathTools(platform)
  const paths = [tools.normalize(input), tools.normalize(resolvedPath)]
  if (paths.some(candidate => !candidate)) return decision('review', false)
  if ([input, resolvedPath].some(candidate => isPrivatePathLexical(candidate))) return decision('protected', false)
  const evaluated = classify(paths, compileRules(rules, tools), tools)
  if ([input, resolvedPath].some(candidate => isPrivatePathLexical(candidate, { includeAncestors: true }))) {
    return { ...evaluated, allowsAggregate: false }
  }
  return evaluated
}

function createSourcePathEvaluator(rules, { fs = fileSystem, platform = process.platform } = {}) {
  const tools = pathTools(platform)
  const compiled = compileRules(rules, tools)
  let protectedPaths
  const verifiedAncestors = new Set()
  const canonicalProtection = () => protectedPaths ??= Promise.all(
    compiled.filter(rule => rule.mode === 'protected').map(async rule => {
      try {
        const normalized = tools.normalize(await fs.realpath(rule.path))
        return { rule: normalized && { mode: 'protected', normalized } }
      } catch {
        const root = tools.root(rule.normalized)
        // An unavailable Windows drive cannot contain a verified path on a different drive.
        // A missing path on a mounted drive can still be an unresolved alias.
        if (platform === 'win32' && /^[a-z]:[\\]$/i.test(root)) {
          try {
            await fs.lstat(root)
          } catch (error) {
            if (['ENOENT', 'ENODEV', 'ENXIO'].includes(error.code)) return { offlineRoot: root }
          }
        }
        return { rule: null }
      }
    }),
  )

  return async input => {
    const lexical = tools.normalize(input)
    if (!lexical) return decision('review', false)
    if (isPrivatePathLexical(input)) return decision('protected', false)
    const lexicalDecision = classify([lexical], compiled, tools)
    if (lexicalDecision.disposition === 'protected') return lexicalDecision
    try {
      const resolved = tools.normalize(await fs.realpath(input))
      if (!resolved) return decision('review', false)
      if (isPrivatePathLexical(resolved)) return decision('protected', false)
      const protection = await canonicalProtection()
      const canonicalRules = protection.flatMap(entry => entry.rule ? [entry.rule] : [])
      const evaluated = classify([lexical, resolved], [...compiled, ...canonicalRules], tools)
      if (evaluated.disposition === 'protected') return evaluated
      if (protection.some(entry => !entry.rule && (!entry.offlineRoot || entry.offlineRoot === tools.root(resolved)))) {
        return decision('review', false)
      }
      // Canonical aliases can identify protected sources, but cannot grant trust.
      if (resolved !== lexical) return decision('review', false)
      const inputStat = await fs.lstat(input)
      if (!inputStat.isFile() && !inputStat.isDirectory()) return decision('review', false)
      if (inputStat.isSymbolicLink() || (inputStat.isFile() && inputStat.nlink > 1)) return decision('review', false)
      const checkedAncestors = []
      let component = tools.dirname(lexical)
      while (!verifiedAncestors.has(component)) {
        const ancestor = await fs.lstat(component)
        if (!ancestor.isDirectory() || ancestor.isSymbolicLink()) return decision('review', false)
        checkedAncestors.push(component)
        const parent = tools.dirname(component)
        if (parent === component) break
        component = parent
      }
      for (const ancestor of checkedAncestors) verifiedAncestors.add(ancestor)
      if (isPrivatePathLexical(input, { includeAncestors: true }) ||
          isPrivatePathLexical(resolved, { includeAncestors: true })) {
        return { ...evaluated, allowsAggregate: false }
      }
      return evaluated
    } catch {
      return decision('review', false)
    }
  }
}

async function loadSourceRules() {
  const { getExistingDatabasePathForSnapshot } = require('../database/sqlite')
  const databasePath = getExistingDatabasePathForSnapshot()
  if (!databasePath) throw new Error('SOURCE_POLICY_UNAVAILABLE')
  const Database = require('better-sqlite3')
  const { listSourceRules } = require('../database/library-policy-repository')
  const connection = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    return listSourceRules(connection)
  } finally {
    connection.close()
  }
}

async function evaluateDirectoryTree(rootPath, evaluateSource, checkpoint) {
  const result = await evaluateSource(rootPath)
  if (!result.traversable || !result.allowsAggregate) return decision('review', false)
  let general = result.contentRating === 'general'
  const pending = [rootPath]
  while (pending.length) {
    await checkpoint?.()
    const directory = pending.pop()
    const current = await evaluateSource(directory)
    if (!current.traversable || !current.allowsAggregate) return decision('review', false)
    const entries = await fileSystem.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      await checkpoint?.()
      const entryPath = nodePath.join(directory, entry.name)
      const child = await evaluateSource(entryPath)
      if (!child.traversable || !child.allowsAggregate) return decision('review', false)
      general &&= child.contentRating === 'general'
      if (entry.isDirectory()) pending.push(entryPath)
    }
  }
  return decision(general ? 'general' : 'review', true, true)
}

module.exports = { evaluateSourcePath, createSourcePathEvaluator, evaluateDirectoryTree, loadSourceRules }
