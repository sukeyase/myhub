/** Presentation geometry only; never changes playback or application navigation. */
export function positionAudioPanel(
  anchor: { right: number; bottom: number },
  panel: { height: number },
  viewport: { width: number; height: number; left?: number; top?: number },
): Record<string, string> {
  const gutter = 12
  const originX = viewport.left || 0
  const originY = viewport.top || 0
  const width = Math.min(360, Math.max(0, viewport.width - gutter * 2))
  const maxHeight = Math.max(0, viewport.height - gutter * 2)
  const height = Math.min(panel.height, maxHeight)
  const left = Math.max(originX + gutter, Math.min(anchor.right + gutter, originX + viewport.width - gutter - width))
  const top = Math.max(originY + gutter, Math.min(anchor.bottom - height, originY + viewport.height - gutter - height))
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, maxHeight: `${maxHeight}px` }
}
