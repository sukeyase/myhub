export interface BackgroundProviderStatus {
  ok: true
  provider: 'wallpaper-engine'
  phase: 'reserved'
  enabled: false
  fallback: 'static'
  capabilities: {
    launch: false
    embed: false
  }
}

export interface BackgroundProviderStatusUnauthorized {
  ok: false
  code: 'UNAUTHORIZED'
  message: string
}

export type BackgroundProviderStatusResult =
  | BackgroundProviderStatus
  | BackgroundProviderStatusUnauthorized
