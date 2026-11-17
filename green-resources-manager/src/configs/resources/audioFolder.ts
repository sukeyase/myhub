import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_SelectFolder,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'

/** Resource fields, presentation metadata, and persistence for AudioFolder. */
export class AudioFolder extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "audioFolder",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("文件夹名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("文件夹描述", false),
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
    editType: new FormField_SelectFolder("文件夹路径", true),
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

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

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
    subtitle: "artist",
    extra: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "audioCount",
      render: (value: any) => `${value || 0} 个音频`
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
        field: "audioCount",
        label: "",
        render: (value: any) => value ? `${value} 个音频` : ''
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
        label: "文件夹路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "audioCount",
        label: "音频数量",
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
    return ["resourceType", "name", "description", "artist", "tags", "actors", "resourcePath", "coverPath"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未打开",
      justAccessed: "刚刚",
      accessAction: "打开",
      yesterdayAccessed: "昨天"
    }
  }

  static override getDefaultIcon(): string {
    return "./cover-placeholder.svg"
  }

  get lastViewed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "audioFolder",
      name: this.name.value || "",
      description: this.description.value || "",
      artist: this.artist.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      actors: Array.isArray(this.actors.value) ? [...this.actors.value] : [],
      resourcePath: this.resourcePath.value || "",
      coverPath: this.coverPath.value || "",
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
