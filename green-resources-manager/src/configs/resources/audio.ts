import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'

/** Resource fields, presentation metadata, and persistence for Audio. */
export class Audio extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "audio",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("音频名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("备注", false),
  })

  artist = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("艺术家", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("标签", false),
  })

  actors = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("演员", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("音频文件", [
        {
          name: "音频文件",
          extensions: ["mp3", "wav", "flac", "aac", "ogg", "m4a", "wma", "opus"]
        },
        {
          name: "所有文件",
          extensions: ["*"]
        }
      ], true),
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("缩略图", [
        {
          name: "图片文件",
          extensions: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg"]
        },
        {
          name: "所有文件",
          extensions: ["*"]
        }
      ], false),
  })

  duration = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".mp3", ".wav", ".flac", ".aac", ".ogg", ".m4a", ".wma", ".opus", ".ape", ".alac", ".aiff", ".mid", ".midi"]

  static editDialogConfig = {
    addTitle: "添加音频",
    editTitle: "编辑音频"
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
      label: "播放"
    },
    {
      key: "addToPlaylist",
      icon: "icon:plus",
      label: "添加到播放列表"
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
      key: "delete",
      icon: "icon:trash",
      label: "删除音频"
    }
  ]

  static actionConfig = {
    key: "play",
    icon: "icon:play",
    label: "播放",
    handlerName: "playAudio"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "artist",
    extra: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "duration",
      formatter: "formatAudioDuration"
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
        field: "playCount",
        label: "播放",
        formatter: "formatPlayCount"
      },
      {
        type: "date",
        field: "lastPlayed",
        label: "",
        formatter: "formatLastPlayed"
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
        field: "artist",
        label: "艺术家",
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
        label: "音频路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "playCount",
        label: "播放次数",
        formatter: undefined,
        defaultValue: "0 次"
      },
      {
        field: "lastPlayed",
        label: "最后播放",
        formatter: "formatLastPlayed",
        defaultValue: "从未播放"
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
        label: "播放",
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
        key: "delete",
        icon: "icon:trash",
        label: "删除音频",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "artist", "tags", "actors", "resourcePath", "coverPath"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未播放",
      justAccessed: "刚刚",
      accessAction: "播放",
      yesterdayAccessed: "昨天"
    }
  }

  static override getDefaultIcon(): string {
    return "./cover-placeholder.svg"
  }

  get lastPlayed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  get playCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "audio",
      name: this.name.value || "",
      description: this.description.value || "",
      artist: this.artist.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      actors: Array.isArray(this.actors.value) ? [...this.actors.value] : [],
      resourcePath: this.resourcePath.value || "",
      coverPath: this.coverPath.value || "",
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
