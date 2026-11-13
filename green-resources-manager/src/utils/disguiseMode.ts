const APPEARANCE_SETTINGS_KEY = 'butter-manager-settings'

export function isDisguiseModeEnabled(): boolean {
  try {
    const stored = localStorage.getItem(APPEARANCE_SETTINGS_KEY)
    return stored !== null && JSON.parse(stored)?.disguiseMode === true
  } catch {
    return false
  }
}
