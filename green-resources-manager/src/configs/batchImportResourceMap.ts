/**
 * ============================================================================
 * 批量导入共享资源类型映射（Phase 7 修正版）
 * ============================================================================
 *
 * 生产映射：为所有支持批量导入的页面类型提供完整的 ResourceClassDescriptor，
 * 包含 resourceClass 和 resourceTypeValue。
 *
 * 测试不得独立维护映射副本，必须使用此文件或通过真实页面链验证。
 */

import { Game } from './resources/game'
import { Software } from './resources/soft'
import { Manga } from './resources/manga'
import { SingleImage } from './resources/singleImage'
import { Video } from './resources/video'
import { VideoFolder } from './resources/videoFolder'
import { Novel } from './resources/novel'
import { Audio } from './resources/audio'
import { AudioFolder } from './resources/audioFolder'
import { Website } from './resources/website'
import { Other } from './resources/other'
import type { ResourceClassDescriptor } from '../services/BatchImportService'

/** 完整的生产 ResourceClassDescriptor 映射。key 为页面资源类型名（GenericResourceView 使用的名称）。 */
export const PRODUCTION_RESOURCE_CLASS_MAP: Record<string, ResourceClassDescriptor> = {
  Game: {
    resourceClass: Game,
    resourceTypeValue: 'game',
  },
  Software: {
    resourceClass: Software,
    resourceTypeValue: 'software',
  },
  Image: {
    resourceClass: Manga,
    resourceTypeValue: 'manga',
  },
  Manga: {
    resourceClass: Manga,
    resourceTypeValue: 'manga',
  },
  SingleImage: {
    resourceClass: SingleImage,
    resourceTypeValue: 'single-image',
  },
  Video: {
    resourceClass: Video,
    resourceTypeValue: 'movie',
  },
  Anime: {
    resourceClass: VideoFolder,
    resourceTypeValue: 'animation',
  },
  Novel: {
    resourceClass: Novel,
    resourceTypeValue: 'novel',
  },
  Audio: {
    resourceClass: Audio,
    resourceTypeValue: 'audio',
  },
  AudioFolder: {
    resourceClass: AudioFolder,
    resourceTypeValue: 'audioFolder',
  },
  Website: {
    resourceClass: Website,
    resourceTypeValue: 'website',
  },
  Other: {
    resourceClass: Other,
    resourceTypeValue: 'other',
  },
}
