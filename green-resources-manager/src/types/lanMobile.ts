export interface LanMobileInterface {
  address: string
  name: string
}

export interface LanMobileStatus {
  ok: true
  enabled: boolean
  interfaces: LanMobileInterface[]
  url?: string
  fingerprint?: string
  code?: string
  codeExpiresAt?: number
  connectedDevices?: number
}

export type LanMobileStatusResult = LanMobileStatus | { ok: false; error: string }
