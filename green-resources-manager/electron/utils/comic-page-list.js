'use strict'

const path = require('node:path')
const { SUPPORTED_IMAGE_FORMATS } = require('./constants')

const extensions = new Set(SUPPORTED_IMAGE_FORMATS.map(format => '.' + format.toLowerCase()))

function sortComicPageNames(names) {
  return names.filter(name => !/[\\/]$/.test(name) && extensions.has(path.extname(name).toLowerCase()))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))
}

module.exports = { sortComicPageNames }
