// Deliberately tiny, dependency-free 2.5D parameter driver. Not a Cubism rig.
export function poseAt(seconds, pointer = { x: 0, y: 0 }, enabled = true) {
  if (!enabled) return { bodyScale: 1, headY: 0, headAngle: 0, headScale: 1, planeX: 0, planeY: 0, foregroundX: 0, foregroundY: 0, light: .1 }
  const x = Math.max(-1, Math.min(1, Number.isFinite(pointer.x) ? pointer.x : 0))
  const y = Math.max(-1, Math.min(1, Number.isFinite(pointer.y) ? pointer.y : 0))
  const breath = Math.sin(seconds * Math.PI * 2 / 5.8)
  return {
    bodyScale: 1 + breath * .002,
    headY: -breath * 2.5,
    headAngle: Math.sin(seconds * Math.PI * 2 / 12) * .65 + x * .6,
    headScale: 1 - Math.abs(x) * .008,
    planeX: x * 5, planeY: y * 2,
    foregroundX: x * 15, foregroundY: y * 5,
    light: .1 + breath * .025,
  }
}
