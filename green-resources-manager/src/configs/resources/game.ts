import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectEngine,
  FormField_SelectFile,
  FormField_SelectGameCover,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { GameLaunchConfigError, type GameLaunchConfig, type GameLaunchConfigResult } from '../../types/gameLaunchConfig'
import { validateGameLaunchConfig } from '../../utils/gameLaunchConfig'

/** Resource fields, presentation metadata, and persistence for Game. */
export class Game extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "game",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("游戏名", true),
  })

  nickname = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("昵称", false),
  })

  nameZh = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("中文名", false),
  })

  nameEn = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("英文名", false),
  })

  nameJa = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("日文名", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("游戏简介", false),
  })

  developers = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("开发商", false),
  })

  publisher = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("发行商", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("标签", false),
  })

  engine = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectEngine("选择游戏引擎", false),
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectGameCover("游戏封面", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("游戏路径", [
        {
          name: "可执行文件",
          extensions: ["exe", "bat", "ps1"]
        },
        {
          name: "快捷方式",
          extensions: ["lnk"]
        },
        {
          name: "KRKR 项目文件",
          extensions: ["tjs", "xp3"]
        },
        {
          name: "ONS 脚本文件",
          extensions: ["txt", "dat", "___", "nt2", "nt3"]
        }
      ], true),
  })

  launchConfig = new ResourceField<GameLaunchConfig | null>({
    saveable: true,
    defaultValue: null,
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

  static acceptedExtensions = [".exe", ".swf", ".bat", ".lnk", ".zip", ".rar", ".7z", ".tar", ".gz", ".tar.gz", ".bz2", ".tar.bz2", ".xz", ".tar.xz"]

  static editDialogConfig = {
    addTitle: "添加游戏",
    editTitle: "编辑游戏"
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
      label: "启动游戏"
    },
    {
      key: "launchWithLocale",
      icon: "icon:website",
      label: "转区启动"
    },
    {
      key: "folder",
      icon: "icon:folder",
      label: "打开文件夹"
    },
    {
      key: "screenshot-folder",
      icon: "icon:camera",
      label: "打开截图文件夹"
    },
    {
      key: "update-folder-size",
      icon: "icon:chart",
      label: "更新文件夹大小"
    },
    {
      key: "compress",
      icon: "icon:archive",
      label: "压缩文件",
      children: [
        {
          key: "compress-to",
          icon: "icon:archive",
          label: "压缩到指定目录..."
        },
        {
          key: "compress-here",
          icon: "icon:archive",
          label: "压缩到当前目录"
        }
      ]
    },
    {
      key: "extract",
      icon: "icon:other",
      label: "解压文件",
      children: [
        {
          key: "extract",
          icon: "icon:other",
          label: "解压到指定目录..."
        },
        {
          key: "extract-here",
          icon: "icon:other",
          label: "解压到当前目录"
        }
      ]
    },
    {
      key: "edit",
      icon: "icon:edit",
      label: "编辑信息"
    },
    {
      key: "remove",
      icon: "icon:trash",
      label: "删除游戏"
    }
  ]

  static actionConfig = {
    key: "launch",
    icon: "icon:play",
    label: "启动游戏",
    handlerName: "launchExecutable"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "description",
    extra: "developers",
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
        hideWhenEmpty: true,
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
        field: "developers",
        label: "开发商",
        formatter: undefined,
        arrayJoin: "、"
      },
      {
        field: "publisher",
        label: "发行商",
        formatter: undefined
      },
      {
        field: "engine",
        label: "引擎",
        formatter: undefined
      },
      {
        field: "resourcePath",
        label: "游戏路径",
        formatter: undefined,
        fallbackFields: ["executablePath"]
      }
    ],
    dataRecords: [
      {
        field: "playTime",
        label: "总游戏时长",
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
        label: "最后游玩",
        formatter: "formatLastPlayed",
        defaultValue: "从未游玩"
      },
      {
        field: "firstPlayed",
        label: "第一次游玩",
        formatter: "formatFirstPlayed",
        defaultValue: "从未游玩"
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
        label: "开始游戏",
        class: "btn-play",
        showCondition: {
          notArchive: false,
          runningAlternative: {
            key: "terminate",
            icon: "icon:stop",
            label: "结束游戏",
            class: "btn-stop-game"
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
        label: "删除游戏",
        class: "btn-remove"
      }
    ],
    previewArea: "useScreenshotFolder"
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "nickname", "nameZh", "nameEn", "nameJa", "description", "developers", "publisher", "tags", "engine", "resourcePath"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未游玩",
      justAccessed: "刚刚",
      accessAction: "游玩",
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
    return this.getSaveDataWithLaunchConfig(this.launchConfig.value)
  }

  getSaveDataWithLaunchConfig(candidate: unknown): Record<string, any> {
    const result = validateGameLaunchConfig(candidate)
    if (!result.ok) throw new GameLaunchConfigError()
    const data: Record<string, any> = {
      id: this.id.value || this.generateId(),
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "game",
      name: this.name.value || "",
      nickname: this.nickname.value || "",
      nameZh: this.nameZh.value || "",
      nameEn: this.nameEn.value || "",
      nameJa: this.nameJa.value || "",
      description: this.description.value || "",
      developers: Array.isArray(this.developers.value) ? [...this.developers.value] : [],
      publisher: this.publisher.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      engine: this.engine.value || "",
      coverPath: this.coverPath.value || "",
      resourcePath: this.resourcePath.value || "",
      folderSize: this.folderSize.value || 0,
      playTime: this.playTime.value || 0,
      playCount: this.playCount.value || 0,
      visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
      addedDate: this.addedDate.value || "",
      rating: this.rating.value || 0,
      comment: this.comment.value || "",
      isFavorite: this.isFavorite.value || false,
      storageBinding: this.storageBinding.value ?? null,
      parentFolderId: this.parentFolderId.value ?? null,
    }
    if (result.value !== null) data.launchConfig = result.value
    return data
  }

  getLaunchConfigResult(): GameLaunchConfigResult {
    return validateGameLaunchConfig(this.launchConfig.value)
  }

  setLaunchConfig(candidate: unknown): GameLaunchConfigResult {
    const result = validateGameLaunchConfig(candidate)
    if (result.ok) {
      const stored = validateGameLaunchConfig(result.value)
      if (stored.ok) this.launchConfig.value = stored.value
    }
    return result
  }
}
