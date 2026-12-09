export type ResourcePreviewFormatCategory =
  | 'archive'
  | 'executable'
  | 'document'
  | 'media'
  | 'code'
  | 'data'

export type ResourcePreview =
  | {
      kind: 'thumbnail'
      thumbnailUrl: string
      developmentThumbnailUrl?: string
      width?: number
      height?: number
      aspectRatio?: number
      formatBadge: string
      formatCategory: ResourcePreviewFormatCategory
    }
  | {
      kind: 'animated-gif'
      gifDataUrl: string
    }
  | {
      kind: 'format'
      iconDataUrl: string | null
      formatBadge: string
      formatCategory: ResourcePreviewFormatCategory
      textExcerpt?: string
    }

export interface GetResourcePreviewInput {
  resourcePath: string
  resourceType?: string
  animatedGif?: boolean
  resourceId?: string
  storageBinding?: import('./storageBinding').StorageBinding | null
}

export type GetResourcePreviewResult =
  | { success: true; data: ResourcePreview }
  | { success: false; error: { code: string; message: string } }
