// Optional customization: main owns both directory selection and native URLs.
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const dataRoot = require('./data-root')

function getDisguiseDirectory() {
  const writable = path.join(dataRoot.resolveDataRoot(), 'disguise')
  // Smoke/temporary runs must never inspect installed or personal customization.
  if (dataRoot.isPackagedLinux() && !dataRoot.getTempDataRoot() && !fs.existsSync(writable)) {
    const bundled = path.join(process.resourcesPath, '..', 'disguise')
    if (fs.existsSync(bundled)) return bundled
  }
  fs.mkdirSync(writable, { recursive: true })
  return writable
}

function readDisguiseFiles() {
  const directory = getDisguiseDirectory()
  // Do not follow links to arbitrary files outside this optional directory.
  if (!fs.lstatSync(directory).isDirectory()) throw new Error('Invalid disguise directory')
  const entries = fs.readdirSync(directory, { withFileTypes: true })
  const images = entries.filter(entry => entry.isFile()
    && /\.(jpg|jpeg|png|gif|bmp|webp|svg)$/i.test(entry.name)).map(entry => entry.name)
  let texts = []
  const textEntry = entries.find(entry => entry.name === 'disguise.txt' && entry.isFile())
  if (textEntry) {
    try {
      texts = fs.readFileSync(path.join(directory, textEntry.name), 'utf8')
        .split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    } catch (_) { /* Optional text failure retains renderer defaults. */ }
  }
  return {
    success: true,
    images,
    imageUrls: images.map(name => pathToFileURL(path.join(directory, name)).href),
    texts,
    directory,
    hasImages: images.length > 0,
    hasTexts: texts.length > 0,
  }
}

module.exports = { readDisguiseFiles }
