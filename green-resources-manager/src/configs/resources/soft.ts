import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'

/** Resource fields, presentation metadata, and persistence for Software. */
export class Software extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "software",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("软件名称", false),
  })

  nickname = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("软件别名", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("软件简介", false),
  })

  developer = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("开发商", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("软件标签", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("软件文件", [
        {
          name: "可执行文件",
          extensions: ["exe", "swf", "bat"]
        },
        {
          name: "压缩文件",
          extensions: ["zip", "rar", "7z", "tar", "gz", "tar.gz", "bz2", "tar.bz2", "xz", "tar.xz"]
        }
      ], true),
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("软件封面", [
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

  playTime = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  playCount = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".exe", ".msi", ".dmg", ".app", ".apk", ".bat", ".sh", ".zip", ".rar", ".7z", ".tar", ".gz", ".tar.gz", ".bz2", ".tar.bz2", ".xz", ".tar.xz"]

  static editDialogConfig = {
    addTitle: "添加软件",
    editTitle: "编辑软件"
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
      label: "启动软件"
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
      label: "删除软件"
    }
  ]

  static actionConfig = {
    key: "launch",
    icon: "icon:play",
    label: "启动软件",
    handlerName: "launchExecutable"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "developer",
    extra: "description",
    tags: "tags",
    maxTags: 9,
    showExeIcon: true,
    badge: {
      field: "folderSize",
      formatter: "formatFolderSize"
    },
    stats: [
      {
        type: "text",
        field: "playTime",
        label: "总时长:",
        formatter: "formatPlayTime"
      },
      {
        type: "text",
        field: "lastPlayed",
        label: "",
        formatter: "formatLastPlayed",
        showRunningStatus: true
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
        field: "developer",
        label: "开发商",
        formatter: undefined
      },
      {
        field: "resourcePath",
        label: "软件路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "playTime",
        label: "总运行时长",
        formatter: "formatPlayTime",
        defaultValue: "0 分钟"
      },
      {
        field: "playCount",
        label: "运行次数",
        formatter: undefined,
        defaultValue: "0 次"
      },
      {
        field: "lastPlayed",
        label: "最后运行",
        formatter: "formatLastPlayed",
        defaultValue: "从未运行"
      },
      {
        field: "firstPlayed",
        label: "第一次运行",
        formatter: "formatFirstPlayed",
        defaultValue: "从未运行"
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
        label: "启动软件",
        class: "btn-play",
        showCondition: {
          notArchive: true,
          runningAlternative: {
            key: "terminate",
            icon: "icon:stop",
            label: "结束软件",
            class: "btn-stop-software"
          }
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
        label: "删除软件",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "developer", "tags", "resourcePath", "coverPath"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未运行",
      justAccessed: "刚刚",
      accessAction: "运行",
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

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "software",
      name: this.name.value || "",
      nickname: this.nickname.value || "",
      description: this.description.value || "",
      developer: this.developer.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      resourcePath: this.resourcePath.value || "",
      coverPath: this.coverPath.value || "",
      folderSize: this.folderSize.value ?? 0,
      playTime: this.playTime.value ?? 0,
      playCount: this.playCount.value ?? 0,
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
