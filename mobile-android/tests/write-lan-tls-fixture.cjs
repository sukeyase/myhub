const { writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

const address = process.argv[2]
const certificatePath = process.argv[3]
if (!address || !certificatePath) throw new Error('Expected a private IPv4 and certificate output path')

const { createLanTlsIdentity } = require(resolve(__dirname, '../../green-resources-manager/electron/lan/lan-tls-identity.js'))
const identity = createLanTlsIdentity(address)
try {
  writeFileSync(certificatePath, identity.cert, { flag: 'wx' })
  process.stdout.write(identity.fingerprint + '\n')
} finally {
  identity.key.fill(0)
}
