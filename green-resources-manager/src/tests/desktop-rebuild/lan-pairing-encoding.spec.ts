import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createLanPairLink, secureLanPairingAddress } from '../../utils/lanPairingLink'
import { pairingQrModules } from '../../utils/lanPairingQr'

const pin = '0123456789abcdef'.repeat(4)
const endpoint = `https://192.168.255.255:65535#sha256=${pin}`
const expectedLink = 'myhub://pair?endpoint=https%3A%2F%2F192.168.255.255%3A65535%23sha256%3D' +
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef&code=012345'

describe('LAN pairing link and QR encoding', () => {
  it('encodes the canonical pinned endpoint and preserves the leading zero in the code', () => {
    expect(secureLanPairingAddress(endpoint, pin)).toBe(endpoint)
    expect(createLanPairLink(endpoint, '012345')).toBe(expectedLink)
    expect(secureLanPairingAddress(endpoint, '0'.repeat(64))).toBeUndefined()
    expect(secureLanPairingAddress(endpoint.replace('192.168.', '192.167.'), pin)).toBeUndefined()
    expect(secureLanPairingAddress(endpoint.replace('65535', '65536'), pin)).toBeUndefined()
  })

  it('matches a QR Model 2 version 8-L byte-mode reference matrix for the 147-byte link', () => {
    const matrix = pairingQrModules(expectedLink)
    expect(matrix).toHaveLength(49)
    expect(matrix.every(row => row.length === 49)).toBe(true)
    const flattened = matrix.flat().map(Number).join('')
    // Reference generated with Python qrcode, byte mode, mask 0, no quiet zone.
    expect(createHash('sha256').update(flattened).digest('hex'))
      .toBe('b45a15f9cf70e3dd44df64ad4c9edfa9401e45ad902c7d719b78c7af20cd5784')
  })
})
