const OCTET = '(?:0|[1-9][0-9]{0,2})'
const PINNED_ENDPOINT = new RegExp(
  `^https://((?:10|172|192)\\.${OCTET}\\.${OCTET}\\.${OCTET}):([1-9][0-9]{0,4})#sha256=([a-f0-9]{64})$`,
)

export function secureLanPairingAddress(address?: string, fingerprint?: string): string | undefined {
  if (!address || !fingerprint) return undefined
  const match = PINNED_ENDPOINT.exec(address)
  if (!match || match[0] !== address || match[3] !== fingerprint.toLowerCase() || Number(match[2]) > 65535) {
    return undefined
  }
  const octets = match[1].split('.').map(Number)
  if (octets.some(value => value > 255)) return undefined
  const [first, second] = octets
  if (first === 192 && second !== 168) return undefined
  if (first === 172 && (second < 16 || second > 31)) return undefined
  return address
}

export function createLanPairLink(endpoint: string, code: string): string {
  return `myhub://pair?endpoint=${encodeURIComponent(endpoint)}&code=${code}`
}
