import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_SelectVideoThumbnail,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'

/** Resource fields, presentation metadata, and persistence for Video. */
export class Video extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "movie",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("视频名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("视频描述", false),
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

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("视频文件", [
        {
          name: "视频文件",
          extensions: ["mp4", "avi", "mkv", "mov", "wmv", "flv", "webm", "m4v"]
        },
        {
          name: "所有文件",
          extensions: ["*"]
        }
      ], true),
  })

  openWith = new ResourceField<unknown>({
    saveable: true,
    defaultValue: null,
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    defaultValue: "",
  })

  thumbnail = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectVideoThumbnail("缩略图", false),
  })

  duration = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".mp4", ".avi", ".mkv", ".mov", ".wmv", ".flv", ".webm", ".m4v", ".mpg", ".mpeg", ".3gp", ".ogv", ".ts", ".m2ts"]

  static editDialogConfig = {
    addTitle: "添加视频",
    editTitle: "编辑视频"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "play",
      icon: "icon:play",
      label: "播放视频"
    },
    {
      key: "openWithDefault",
      icon: "icon:window",
      label: "使用系统默认程序打开"
    },
    {
      key: "folder",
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
      label: "删除视频"
    }
  ]

  static actionConfig = {
    key: "play",
    icon: "icon:play",
    label: "播放视频",
    handlerName: "playVideo"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "series",
    extra: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "duration",
      formatter: "formatDuration"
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
        type: "count",
        field: "watchCount",
        label: "观看",
        formatter: "formatWatchCount"
      },
      {
        type: "date",
        field: "lastWatched",
        label: "",
        formatter: "formatLastWatched"
      }
    ]
  }

  static detailPanelConfig = {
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
        field: "resourcePath",
        label: "视频路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "watchCount",
        label: "观看次数",
        formatter: undefined,
        defaultValue: "0 次"
      },
      {
        field: "lastWatched",
        label: "最后观看",
        formatter: "formatLastPlayed",
        defaultValue: "从未观看"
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
        key: "play",
        icon: "icon:play",
        label: "播放视频",
        class: "btn-play"
      },
      {
        key: "folder",
        icon: "icon:folder",
        label: "打开文件夹",
        class: "btn-open-folder"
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
        label: "删除视频",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "series", "tags", "actors", "resourcePath", "thumbnail", "duration"]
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

  get lastWatched(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  get watchCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "video",
      name: this.name.value || "",
      description: this.description.value || "",
      series: this.series.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      actors: Array.isArray(this.actors.value) ? [...this.actors.value] : [],
      resourcePath: this.resourcePath.value || "",
      openWith: cloneOpenWithJsonValue(this.openWith.value ?? null),
      ...(this.coverPath.value ? { coverPath: this.coverPath.value } : {}),
      thumbnail: this.thumbnail.value || "",
      duration: this.duration.value ?? 0,
      visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
      addedDate: this.addedDate.value || "",
      rating: this.rating.value || 0,
      comment: this.comment.value || "",
      isFavorite: this.isFavorite.value || false,
      storageBinding: this.storageBinding.value ?? null,
      parentFolderId: this.parentFolderId.value ?? null,
    }
    return data
  }
}
