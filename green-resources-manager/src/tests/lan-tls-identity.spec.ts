// @vitest-environment node
import { createHash, X509Certificate } from 'node:crypto'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const { createLanTlsIdentity, createLanPairingAddress, formatLanFingerprint, isPrivateIPv4 } =
  nodeRequire('../../electron/lan/lan-tls-identity') as {
    createLanTlsIdentity(address: string, now?: number): {
      key: Buffer
      cert: Buffer
      fingerprint: string
      address: string
      validUntil: number
    }
    createLanPairingAddress(address: string, port: number, fingerprint: string): string
    formatLanFingerprint(fingerprint: string): string
    isPrivateIPv4(address: string): boolean
  }

test('creates an ephemeral self-signed identity pinned to the selected private IPv4 endpoint', () => {
  const now = Date.UTC(2026, 10, 25, 12)
  const first = createLanTlsIdentity('192.168.1.20', now)
  const second = createLanTlsIdentity('192.168.1.20', now)
  const certificate = new X509Certificate(first.cert)

  expect(certificate.checkIP('192.168.1.20')).toBe('192.168.1.20')
  expect(certificate.checkIP('192.168.1.21')).toBeUndefined()
  expect(certificate.subject).toContain('CN=myhub LAN endpoint')
  expect(certificate.ca).toBe(false)
  expect(certificate.verify(certificate.publicKey)).toBe(true)
  expect(certificate.validFromDate.getTime()).toBe(now - 5 * 60 * 1000)
  expect(certificate.validToDate.getTime()).toBe(first.validUntil)
  expect(createHash('sha256').update(certificate.raw).digest('hex')).toBe(first.fingerprint)
  expect(first.key.toString('ascii')).toContain('-----BEGIN PRIVATE KEY-----')
  expect(second.fingerprint).not.toBe(first.fingerprint)
  expect(second.key).not.toEqual(first.key)
})

test('formats a copied HTTPS address with a raw pin and a readable fingerprint', () => {
  const fingerprint = '0123456789abcdef'.repeat(4)
  expect(createLanPairingAddress('192.168.1.20', 5566, fingerprint)).toBe(
    'https://192.168.1.20:5566#sha256=' + fingerprint,
  )
  expect(formatLanFingerprint(fingerprint)).toBe('01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF')
})

test('rejects non-private hosts, invalid ports and malformed pins', () => {
  for (const address of ['127.0.0.1', '8.8.8.8', '172.32.0.1', '192.168.001.1', '192.168.1.256']) {
    expect(isPrivateIPv4(address)).toBe(false)
    expect(() => createLanTlsIdentity(address)).toThrow()
    expect(() => createLanPairingAddress(address, 5566, 'a'.repeat(64))).toThrow()
  }
  expect(() => createLanPairingAddress('192.168.1.20', 0, 'a'.repeat(64))).toThrow()
  expect(() => createLanPairingAddress('192.168.1.20', 65536, 'a'.repeat(64))).toThrow()
  expect(() => formatLanFingerprint('a'.repeat(63))).toThrow()
})
