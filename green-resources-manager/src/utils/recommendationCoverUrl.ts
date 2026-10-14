/**
 * Recommendation-only renderer conversion. This formats a source, never grants
 * filesystem access or replaces Electron's protocol/security checks.
 * Preformed URLs keep their query/fragment semantics and existing scheme allowlist.
 * Raw paths encode filename data, including literal percent signs and POSIX backslashes.
 */
export function recommendationCoverUrl(source: string): string {
  if (!source) return ''
  if (/^(?:https?:\/\/|data:|file:)/.test(source)) return source
  const drive = /^[A-Za-z]:[\\/]/.test(source)
  // Do not reinterpret other protocols (including archive:) as local files.
  if (!drive && /^[A-Za-z][A-Za-z\d+.-]*:/.test(source)) return ''
  const unc = source.startsWith('\\\\') || source.startsWith('//')
  const path = drive || unc ? source.replace(/\\/g, '/') : source
  try {
    if (unc) {
      const [host, share, ...rest] = path.slice(2).split('/')
      // An authority must not accidentally introduce userinfo, ports, query or fragment.
      // Device namespaces and incomplete UNC paths are not ordinary cover paths.
      if (!/^[A-Za-z\d](?:[A-Za-z\d.-]*[A-Za-z\d])?$/.test(host) || !share || share === '.' || share === '..') return ''
      return `file://${host}/${[share, ...rest].map(encodeURIComponent).join('/')}`
    }
    const encoded = path.split('/').map((part, index) =>
      drive && index === 0 ? part : encodeURIComponent(part),
    ).join('/')
    // Preserve the old root-relative interpretation for legacy relative cover values.
    return `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`
  } catch {
    // Malformed Unicode must fail closed, never fall back to an unescaped URL.
    return ''
  }
}
