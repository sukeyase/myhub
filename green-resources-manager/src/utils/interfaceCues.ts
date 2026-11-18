/** Original source-defined interface cues. No recordings, downloads, or user-media settings. */
export type InterfaceCue = 'unlock' | 'screenshot' | 'achievement'
const scores: Record<InterfaceCue, { notes: number[]; duration: number }> = {
  unlock: { notes: [440, 660], duration: 0.06 },
  screenshot: { notes: [880], duration: 0.045 },
  achievement: { notes: [440, 550, 660], duration: 0.075 },
}
let context: AudioContext | undefined
const active = new Set<{ oscillator: OscillatorNode; gain: GainNode }>()

function release(node: { oscillator: OscillatorNode; gain: GainNode }) {
  active.delete(node)
  node.oscillator.onended = null
  try { node.oscillator.disconnect() } catch { /* Already disconnected. */ }
  try { node.gain.disconnect() } catch { /* Already disconnected. */ }
}

/** Page teardown only; callers never need to await sound cleanup. */
export function disposeInterfaceCues(): void {
  for (const node of active) {
    try { node.oscillator.stop() } catch { /* Already stopped or not started. */ }
    release(node)
  }
  const previous = context
  context = undefined
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', disposeInterfaceCues)
  try { void previous?.close().catch(() => {}) } catch { /* Audio is best effort. */ }
}

/** Best effort and synchronous: sound can never hold up the successful action. */
export function playInterfaceCue(kind: InterfaceCue): void {
  try {
    if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return
    if (!context || context.state === 'closed') {
      context = new window.AudioContext()
      window.addEventListener('pagehide', disposeInterfaceCues)
    }
    if (context.state !== 'running') {
      // Resume for a future invocation, but never queue this cue after async resume.
      if (context.state === 'suspended') void context.resume().catch(() => {})
      return
    }
    // Drop overlapping cues; at most one short score is active at a time.
    if (active.size) return
    const score = scores[kind]
    const start = context.currentTime
    score.notes.forEach((frequency, index) => {
      const oscillator = context!.createOscillator()
      let gain: GainNode
      try { gain = context!.createGain() } catch (error) { oscillator.disconnect(); throw error }
      const node = { oscillator, gain }
      active.add(node)
      oscillator.onended = () => release(node)
      const time = start + index * (score.duration + 0.015)
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, time)
      gain.gain.setValueAtTime(0, time)
      gain.gain.linearRampToValueAtTime(0.04, time + 0.005)
      gain.gain.linearRampToValueAtTime(0, time + score.duration)
      oscillator.connect(gain)
      gain.connect(context!.destination)
      oscillator.start(time)
      oscillator.stop(time + score.duration)
    })
  } catch {
    disposeInterfaceCues()
  }
}
