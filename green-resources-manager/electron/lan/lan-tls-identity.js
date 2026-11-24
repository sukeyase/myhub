const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto')

const CERTIFICATE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000
const NOT_BEFORE_SKEW_MS = 5 * 60 * 1000
const ECDSA_WITH_SHA256 = sequence(oid('1.2.840.10045.4.3.2'))

function tlv(tag, value) {
  const body = Buffer.from(value)
  let length
  if (body.length < 128) {
    length = Buffer.from([body.length])
  } else {
    const octets = []
    for (let remaining = body.length; remaining > 0; remaining = Math.floor(remaining / 256)) {
      octets.unshift(remaining & 0xff)
    }
    length = Buffer.from([0x80 | octets.length, ...octets])
  }
  return Buffer.concat([Buffer.from([tag]), length, body])
}

function sequence(...parts) {
  return tlv(0x30, Buffer.concat(parts))
}

function encodeBase128(value) {
  const octets = [value & 0x7f]
  for (let remaining = Math.floor(value / 128); remaining > 0; remaining = Math.floor(remaining / 128)) {
    octets.unshift(0x80 | (remaining & 0x7f))
  }
  return Buffer.from(octets)
}

function oid(value) {
  const arcs = value.split('.').map(Number)
  if (arcs.length < 2 || arcs.some(arc => !Number.isSafeInteger(arc) || arc < 0) ||
      arcs[0] > 2 || (arcs[0] < 2 && arcs[1] > 39)) {
    throw new TypeError('Invalid object identifier')
  }
  const encoded = [encodeBase128(arcs[0] * 40 + arcs[1]), ...arcs.slice(2).map(encodeBase128)]
  return tlv(0x06, Buffer.concat(encoded))
}

function integer(value) {
  const bytes = Buffer.from(value)
  const positive = bytes[0] & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes
  return tlv(0x02, positive)
}

function utcTime(date) {
  const year = date.getUTCFullYear()
  if (year < 1950 || year >= 2050) throw new RangeError('Certificate validity date is outside UTCTime range')
  const value = String(year % 100).padStart(2, '0') +
    String(date.getUTCMonth() + 1).padStart(2, '0') +
    String(date.getUTCDate()).padStart(2, '0') +
    String(date.getUTCHours()).padStart(2, '0') +
    String(date.getUTCMinutes()).padStart(2, '0') +
    String(date.getUTCSeconds()).padStart(2, '0') + 'Z'
  return tlv(0x17, Buffer.from(value, 'ascii'))
}

function extension(identifier, value, critical = false) {
  return sequence(oid(identifier), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value))
}

function pem(label, der) {
  const base64 = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')
  return Buffer.from(`-----BEGIN ${label}-----\n${base64}\n-----END ${label}-----\n`, 'ascii')
}

function isPrivateIPv4(address) {
  if (typeof address !== 'string') return false
  const parts = address.split('.')
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255)) {
    return false
  }
  const [first, second] = parts.map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

function createLanTlsIdentity(address, now = Date.now()) {
  if (!isPrivateIPv4(address)) throw new TypeError('A private IPv4 address is required')
  if (!Number.isFinite(now)) throw new TypeError('A valid certificate start time is required')

  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const serial = randomBytes(16)
  serial[0] = (serial[0] & 0x7f) | 0x01

  const commonName = sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from('myhub LAN endpoint', 'utf8')))
  const distinguishedName = sequence(tlv(0x31, commonName))
  const subjectAltName = sequence(tlv(0x87, Buffer.from(address.split('.').map(Number))) )
  const basicConstraints = sequence()
  const keyUsage = tlv(0x03, Buffer.from([7, 0x80]))
  const serverAuth = sequence(oid('1.3.6.1.5.5.7.3.1'))
  const extensions = sequence(
    extension('2.5.29.19', basicConstraints, true),
    extension('2.5.29.15', keyUsage, true),
    extension('2.5.29.17', subjectAltName),
    extension('2.5.29.37', serverAuth),
  )
  const validity = sequence(
    utcTime(new Date(now - NOT_BEFORE_SKEW_MS)),
    utcTime(new Date(now + CERTIFICATE_LIFETIME_MS)),
  )
  const tbsCertificate = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_WITH_SHA256,
    distinguishedName,
    validity,
    distinguishedName,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, extensions),
  )
  const signature = sign('sha256', tbsCertificate, privateKey)
  const certificateDer = sequence(tbsCertificate, ECDSA_WITH_SHA256, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])))
  const certificate = pem('CERTIFICATE', certificateDer)
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const fingerprint = createHash('sha256').update(certificateDer).digest('hex')

  return {
    key: Buffer.from(privateKeyPem, 'ascii'),
    cert: certificate,
    fingerprint,
    address,
    validUntil: now + CERTIFICATE_LIFETIME_MS,
  }
}

function formatLanFingerprint(fingerprint) {
  if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(fingerprint)) {
    throw new TypeError('A SHA-256 certificate fingerprint is required')
  }
  return fingerprint.toUpperCase().match(/.{2}/g).join(':')
}

function createLanPairingAddress(address, port, fingerprint) {
  if (!isPrivateIPv4(address) || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(fingerprint)) {
    throw new TypeError('A private IPv4 address, valid port and SHA-256 fingerprint are required')
  }
  return `https://${address}:${port}#sha256=${fingerprint.toLowerCase()}`
}

module.exports = { createLanTlsIdentity, createLanPairingAddress, formatLanFingerprint, isPrivateIPv4 }
