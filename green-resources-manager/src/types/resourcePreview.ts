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
      formatBadge: string
      formatCategory: ResourcePreviewFormatCategory
    }
  | {
      kind: 'format'
      iconDataUrl: string | null
      formatBadge: string
      formatCategory: ResourcePreviewFormatCategory
    }

export interface GetResourcePreviewInput {
  resourcePath: string
  resourceType?: string
  storageBinding?: import('./storageBinding').StorageBinding | null
}

export type GetResourcePreviewResult =
  | { success: true; data: ResourcePreview }
  | { success: false; error: { code: string; message: string } }
