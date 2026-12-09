/** Shared keyboard guards for Quick Look and the command palette. */
export function hasBlockingShortcutOverlay(allowQuickLook = false): boolean {
  if (typeof document === 'undefined') return false
  const selector = '.fun-modal__overlay, .modal-overlay, .dialog-overlay, .batch-import-overlay, .comic-viewer-overlay, [role="dialog"][aria-modal="true"], [role="alertdialog"]'
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    if (!element.isConnected || element.hidden) continue
    let style: CSSStyleDeclaration | null = null
    try { style = window.getComputedStyle(element) } catch { /* treat unknown visibility as blocking */ }
    if (style && (style.display === 'none' || style.visibility === 'hidden')) continue
    if (allowQuickLook && (element.matches('.quicklook-modal__content') || element.querySelector('.quicklook-modal__content'))) continue
    return true
  }
  return false
}

export function isQuickLookControlTarget(target: EventTarget | null, includeButtons = true): boolean {
  if (!(target instanceof Element)) return false
  const selector = includeButtons
    ? 'input, textarea, select, button, a[href], audio, video, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], .reader-workspace, .text-reader, .pdf-reader'
    : 'input, textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], .reader-workspace, .text-reader, .pdf-reader'
  return Boolean(target.closest(selector))
}

/** Preserve keyboard semantics for controls nested inside a selectable card. */
export function isNestedQuickLookInteractiveTarget(target: EventTarget | null, currentTarget: EventTarget | null): boolean {
  if (!(target instanceof Element) || target === currentTarget) return false
  const control = target.closest(
    'button, a[href], input, textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [tabindex]:not([tabindex="-1"])',
  )
  return Boolean(control && control !== currentTarget)
}

export function isQuickLookEditorOrReaderTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], audio, video, .reader-workspace, .text-reader, .pdf-reader'))
}
