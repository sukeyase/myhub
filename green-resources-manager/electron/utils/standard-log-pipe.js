'use strict'

const guardedStreams = new WeakSet()

function guardStandardLogPipes({ stdout, stderr }) {
  for (const [stream, fd] of [[stdout, 1], [stderr, 2]]) {
    if (!stream || stream.fd !== fd || guardedStreams.has(stream)) continue

    stream.prependListener('error', error => {
      if (error?.code === 'EPIPE' && error.syscall === 'write') return
      // Without another listener, preserve EventEmitter's unhandled error behavior.
      if (stream.listenerCount('error') === 1) throw error
    })
    guardedStreams.add(stream)
  }
}

module.exports = { guardStandardLogPipes }
