import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFolder,
  FormField_SelectVideoThumbnail,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'
import type { FolderVideo } from '../../types/video'

function isValidVideoCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Resource fields, presentation metadata, and persistence for VideoFolder. */
export class VideoFolder extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "animation",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("文件夹名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("文件夹描述", false),
  })

  series = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("系列名", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("视频标签", false),
  })

  actors = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("演员", false),
  })

  voiceActors = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("声优", false),
  })

  productionTeam = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("制作组", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFolder("文件夹路径", true),
  })

  openWith = new ResourceField<unknown>({
    saveable: true,
    defaultValue: null,
  })

  thumbnail = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectVideoThumbnail("缩略图", false),
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  folderVideos?: FolderVideo[]
  videoCount?: number

  static acceptedExtensions = ["<folder>"]

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "open",
      icon: "icon:folder",
      label: "打开文件夹"
    },
    {
      key: "edit",
      icon: "icon:edit",
      label: "编辑信息"
    },
    {
      key: "remove",
      icon: "icon:trash",
      label: "移除记录"
    }
  ]

  static actionConfig = {
    key: "open",
    icon: "icon:folder",
    label: "打开文件夹",
    handlerName: "openFolder"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "series",
    extra: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "videoCount",
      render: (value: any) => `${value || 0} 个视频`
    },
    specialItems: [
      {
        field: "actors",
        label: "演员:",
        isArray: true,
        maxArrayItems: 2,
        arrayJoin: ", "
      }
    ],
    stats: [
      {
        type: "text",
        field: "videoCount",
        label: "",
        render: (value: any) => value ? `${value} 个视频` : ''
      },
      {
        type: "date",
        field: "addedDate",
        label: "",
        formatter: "formatAddedDate"
      }
    ]
  }

  static detailPanelConfig = {
    type: "folder",
    title: {
      field: "name",
      formatter: undefined
    },
    objectiveInfo: [
      {
        field: "series",
        label: "系列名",
        formatter: undefined
      },
      {
        field: "actors",
        label: "演员",
        formatter: undefined,
        arrayJoin: "、"
      },
      {
        field: "voiceActors",
        label: "声优",
        formatter: undefined,
        arrayJoin: "、"
      },
      {
        field: "productionTeam",
        label: "制作组",
        formatter: undefined,
        arrayJoin: "、"
      },
      {
        field: "resourcePath",
        label: "文件夹路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "videoCount",
        label: "视频数量",
        formatter: undefined,
        defaultValue: "0"
      },
      {
        field: "addedDate",
        label: "添加时间",
        formatter: "formatDate",
        defaultValue: "未知"
      }
    ],
    actions: [
      {
        key: "open",
        icon: "icon:folder",
        label: "打开文件夹",
        class: "btn-play"
      },
      {
        key: "edit",
        icon: "icon:edit",
        label: "编辑信息",
        class: "btn-edit"
      },
      {
        key: "remove",
        icon: "icon:trash",
        label: "删除文件夹",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "tags", "actors", "voiceActors", "productionTeam", "resourcePath", "thumbnail"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未观看",
      justAccessed: "刚刚",
      accessAction: "观看",
      yesterdayAccessed: "昨天"
    }
  }

  static override getDefaultIcon(): string {
    return "./cover-placeholder.svg"
  }

  static override fromJSON<T extends BaseResources>(this: new () => T, data: any): T {
    const resource = super.fromJSON.call(this, data) as T
    const input = data && typeof data === 'object' ? Object.getOwnPropertyDescriptor(data, 'folderVideos') : undefined
    const videos = input && 'value' in input ? BaseResources.extractPrimitiveValue(input.value) : undefined
    const countDescriptor = data && typeof data === 'object' ? Object.getOwnPropertyDescriptor(data, 'videoCount') : undefined
    const storedCount = countDescriptor && 'value' in countDescriptor
      ? BaseResources.extractPrimitiveValue(countDescriptor.value)
      : undefined
    const folder = resource as unknown as VideoFolder
    if (Array.isArray(videos) && videos.length > 0) {
      folder.folderVideos = videos.map(video => ({ ...video, isGeneratingThumbnail: false }))
    }
    folder.videoCount = isValidVideoCount(storedCount)
      ? storedCount
      : Array.isArray(videos) && videos.length > 0
        ? videos.length
        : undefined
    return resource
  }

  get lastViewed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  getSaveData(): Record<string, any> {
    const videoCount = isValidVideoCount(this.videoCount)
      ? this.videoCount
      : Array.isArray(this.folderVideos) && this.folderVideos.length > 0 ? this.folderVideos.length : undefined
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "videoFolder",
      name: this.name.value || "",
      description: this.description.value || "",
      series: this.series.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      actors: Array.isArray(this.actors.value) ? [...this.actors.value] : [],
      voiceActors: Array.isArray(this.voiceActors.value) ? [...this.voiceActors.value] : [],
      productionTeam: Array.isArray(this.productionTeam.value) ? [...this.productionTeam.value] : [],
      resourcePath: this.resourcePath.value || "",
      openWith: cloneOpenWithJsonValue(this.openWith.value ?? null),
      thumbnail: this.thumbnail.value || "",
      visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
      addedDate: this.addedDate.value || "",
      rating: this.rating.value || 0,
      comment: this.comment.value || "",
      isFavorite: this.isFavorite.value || false,
      storageBinding: this.storageBinding.value ?? null,
      parentFolderId: this.parentFolderId.value ?? null,
    }
    if (videoCount !== undefined) data.videoCount = videoCount
    if (Array.isArray(this.folderVideos) && this.folderVideos.length > 0) {
      data.folderVideos = this.folderVideos.map(video => ({
        name: video.name,
        path: video.path,
        size: video.size,
        thumbnail: video.thumbnail,
      }))
    }
    return data
  }
}
