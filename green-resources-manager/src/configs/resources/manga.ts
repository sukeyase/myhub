import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFolder,
  FormField_SelectMangaCover,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'

function isValidPageCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Resource fields, presentation metadata, and persistence for Manga. */
export class Manga extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "manga",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("漫画名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("漫画简介", false),
  })

  author = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("作者", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("漫画标签", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFolder("漫画文件夹路径", true),
  })

  openWith = new ResourceField<unknown>({
    saveable: true,
    defaultValue: null,
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectMangaCover("封面图片", false),
  })

  pagesCount = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  currentPage = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".zip", ".rar", ".7z", ".cbr", ".cbz", ".pdf", "<folder>"]

  static editDialogConfig = {
    addTitle: "添加漫画",
    editTitle: "编辑漫画"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "open",
      icon: "icon:novel",
      label: "打开漫画"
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
      label: "删除漫画"
    }
  ]

  static actionConfig = {
    key: "open",
    icon: "icon:novel",
    label: "打开漫画",
    handlerName: "openAlbum"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "description",
    extra: "author",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "pagesCount",
      render: (value: any) => `${value || 0} 页`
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
        label: "漫画路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "pagesCount",
        label: "总页数",
        formatter: undefined,
        defaultValue: "0"
      },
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
        icon: "icon:novel",
        label: "开始阅读",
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
        label: "删除漫画",
        class: "btn-remove"
      }
    ],
    previewArea: "useSelfFolder"
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "author", "tags", "resourcePath", "coverPath"]
  }

  static override fromJSON<T extends BaseResources>(this: new () => T, data: any): T {
    const resource = super.fromJSON.call(this, data) as T
    const descriptor = data && typeof data === 'object' ? Object.getOwnPropertyDescriptor(data, 'pagesCount') : undefined
    const storedCount = descriptor && 'value' in descriptor
      ? BaseResources.extractPrimitiveValue(descriptor.value)
      : undefined
    const fieldDescriptor = Object.getOwnPropertyDescriptor(resource, 'pagesCount')
    const field = fieldDescriptor && 'value' in fieldDescriptor ? fieldDescriptor.value : undefined
    if (field instanceof ResourceField) {
      field.value = isValidPageCount(storedCount) ? storedCount : field.defaultValue ?? 0
    }
    return resource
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

  get lastViewed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  get viewCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  getSaveData(): Record<string, any> {
    const pagesCount = isValidPageCount(this.pagesCount.value) ? this.pagesCount.value : 0
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "manga",
      name: this.name.value || "",
      description: this.description.value || "",
      author: this.author.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      resourcePath: this.resourcePath.value || "",
      openWith: cloneOpenWithJsonValue(this.openWith.value ?? null),
      coverPath: this.coverPath.value || "",
      pagesCount,
      currentPage: this.currentPage.value ?? 0,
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
