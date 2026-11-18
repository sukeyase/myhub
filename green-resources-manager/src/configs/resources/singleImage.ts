import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectSingleImageFile,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'

/** Resource fields, presentation metadata, and persistence for SingleImage. */
export class SingleImage extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "single-image",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("图片名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("图片简介", false),
  })

  author = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("作者", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("图片标签", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectSingleImageFile("图片文件", [
        {
          name: "图片文件",
          extensions: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg"]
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

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg", ".ico", ".tiff", ".tif", ".heic", ".heif"]

  static editDialogConfig = {
    addTitle: "添加图片",
    editTitle: "编辑图片"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "open",
      icon: "icon:single-image",
      label: "打开图片"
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
      label: "删除图片"
    }
  ]

  static actionConfig = {
    key: "open",
    icon: "icon:single-image",
    label: "打开图片",
    handlerName: "openImage"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "author",
    extra: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "viewCount",
      render: (value: any) => value ? `${value} 次浏览` : ''
    },
    stats: [
      {
        type: "count",
        field: "viewCount",
        label: "浏览",
        formatter: "formatViewCount"
      },
      {
        type: "date",
        field: "lastViewed",
        label: "",
        formatter: "formatLastViewed"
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
        field: "author",
        label: "作者",
        formatter: undefined
      },
      {
        field: "resourcePath",
        label: "图片路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "viewCount",
        label: "浏览次数",
        formatter: undefined,
        defaultValue: "0 次"
      },
      {
        field: "lastViewed",
        label: "最后查看",
        formatter: "formatDate",
        defaultValue: "从未查看"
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
        icon: "icon:single-image",
        label: "打开图片",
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
        label: "删除图片",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "author", "tags", "resourcePath"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未查看",
      justAccessed: "刚刚",
      accessAction: "查看",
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

  get viewCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "singleImage",
      name: this.name.value || "",
      description: this.description.value || "",
      author: this.author.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      resourcePath: this.resourcePath.value || "",
      openWith: cloneOpenWithJsonValue(this.openWith.value ?? null),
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
