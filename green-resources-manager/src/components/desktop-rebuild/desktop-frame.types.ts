export const DESKTOP_FRAME_PANEL_MODES = ['hidden', 'docked', 'overlay'] as const

export type DesktopFramePanelMode = (typeof DESKTOP_FRAME_PANEL_MODES)[number]

export interface DesktopFrameProps {
  navigationMode?: DesktopFramePanelMode
  contextMode?: DesktopFramePanelMode
  ariaLabel?: string
}
