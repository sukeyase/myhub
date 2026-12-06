import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'

/** Resource fields, presentation metadata, and persistence for Other. */
export class Other extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "other",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("资源名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("资源简介", false),
  })

  category = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("资源分类", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("资源标签", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("资源文件", [
        {
          name: "所有文件",
          extensions: ["*"]
        }
      ], true),
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("资源封面", [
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

  folderSize = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = ["*"]

  static editDialogConfig = {
    addTitle: "添加资源",
    editTitle: "编辑资源"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "launch",
      icon: "icon:play",
      label: "打开资源"
    },
    {
      key: "folder",
      icon: "icon:folder",
      label: "打开文件夹"
    },
    {
      key: "update-folder-size",
      icon: "icon:chart",
      label: "更新文件夹大小"
    },
    {
      key: "edit",
      icon: "icon:edit",
      label: "编辑信息"
    },
    {
      key: "remove",
      icon: "icon:trash",
      label: "删除资源"
    }
  ]

  static toolbarConfig = {
    title: "其它资源",
    enableSearch: true,
    enableSort: true,
    enableAdd: true,
    enableExport: true
  }

  static actionConfig = {
    key: "launch",
    icon: "icon:play",
    label: "打开资源",
    handlerName: "launchDefault"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "category",
    extra: "description",
    tags: "tags",
    maxTags: 9,
    stats: [
      {
        type: "text",
        field: "fileFormat",
        label: ""
      },
      {
        type: "text",
        field: "openCount",
        label: "次打开"
      },
      {
        type: "text",
        field: "lastPlayed",
        label: "",
        formatter: "formatLastPlayed"
      }
    ],
    badge: {
      field: "folderSize",
      formatter: "formatFolderSize"
    }
  }

  static detailPanelConfig = {
    type: "other",
    title: {
      field: "name",
      formatter: undefined
    },
    objectiveInfo: [
      {
        field: "category",
        label: "资源分类",
        formatter: undefined
      },
      {
        field: "resourcePath",
        label: "资源路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "fileFormat",
        label: "文件格式",
        formatter: undefined,
        defaultValue: "未知"
      },
      {
        field: "folderSize",
        label: "文件大小",
        formatter: "formatFolderSize",
        defaultValue: "未知大小"
      },
      {
        field: "openCount",
        label: "打开次数",
        formatter: (value: unknown) => `${Number(value) || 0} 次`,
        defaultValue: "0 次"
      },
      {
        field: "lastPlayed",
        label: "最后打开",
        formatter: "formatLastPlayed",
        defaultValue: "从未使用"
      },
      {
        field: "firstPlayed",
        label: "第一次打开",
        formatter: "formatFirstPlayed",
        defaultValue: "从未使用"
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
        key: "launch",
        icon: "icon:play",
        label: "打开资源",
        class: "btn-play",
        showCondition: {
          notArchive: true
        }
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
        label: "删除资源",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "category", "tags", "resourcePath", "coverPath"]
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

  get lastPlayed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  get firstPlayed(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[0]
  }

  get playCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  get openCount(): number {
    return this.playCount
  }

  get fileFormat(): string {
    const resourcePath = String(this.resourcePath.value || "").trim()
    if (!resourcePath) return "未知"
    const pathParts = resourcePath.split(/[\\/]/).filter(Boolean)
    const basename = pathParts[pathParts.length - 1] || ""
    const extension = basename.match(/^.+\.([^.]*)$/)?.[1]
    if (extension) return extension.toUpperCase()
    const isDirectory = this.storageBinding.value?.entryKind === 'directory' || /[\\/]$/.test(resourcePath)
    return isDirectory ? "文件夹" : "无扩展名"
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "other",
      name: this.name.value || "",
      description: this.description.value || "",
      category: this.category.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      resourcePath: this.resourcePath.value || "",
      coverPath: this.coverPath.value || "",
      folderSize: this.folderSize.value ?? 0,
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
