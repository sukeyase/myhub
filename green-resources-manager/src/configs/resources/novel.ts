import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_SelectFile,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { NOVEL_IMPORT_EXTENSIONS } from '../../constants/novelExtensions'
import type { TextEncoding, TextFileFingerprint } from '../../types/textReading'

/** Resource fields, presentation metadata, and persistence for Novel. */
export class Novel extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "novel",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("小说名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("小说简介", false),
  })

  author = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("作者", false),
  })

  genre = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("类型", false),
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("小说标签", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("小说文件", [{ name: '小说文件', extensions: NOVEL_IMPORT_EXTENSIONS.map(extension => extension.slice(1)) }], true),
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_SelectFile("封面图片", [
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

  publishYear = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("出版年份", false),
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  epubLocation = new ResourceField<string>({
    saveable: true,
    defaultValue: "",
  })

  readProgress = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  currentPage = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  currentChapter = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  readTime = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  totalWords = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  totalChars = new ResourceField<number>({
    saveable: true,
    defaultValue: 0,
  })

  encoding = new ResourceField<TextEncoding>({
    saveable: true,
    defaultValue: "auto",
  })

  textFileFingerprint = new ResourceField<TextFileFingerprint | null>({
    saveable: true,
    defaultValue: null,
  })

  publisher = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("出版社", false),
  })

  series = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("丛书", false),
  })

  translator = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("译者", false),
  })

  publishDate = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("出版日期", false),
  })

  isbn = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("ISBN", false),
  })

  language = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("语言", false),
  })

  volume = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("卷号", false),
  })

  static acceptedExtensions = [...NOVEL_IMPORT_EXTENSIONS]

  static editDialogConfig = {
    addTitle: "添加小说",
    editTitle: "编辑小说"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "read",
      icon: "icon:novel",
      label: "开始阅读"
    },
    {
      key: "read-v2",
      icon: "icon:novel",
      label: "使用 EPUB 阅读器 V2"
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
      label: "删除小说"
    }
  ]

  static actionConfig = {
    key: "read",
    icon: "icon:novel",
    label: "开始阅读",
    handlerName: "openNovelReader"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "description",
    extra: "genre",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "totalWords",
      formatter: "formatWordCount"
    },
    progress: {
      field: "readProgress",
      unit: "%"
    },
    stats: [
      {
        type: "text",
        field: "readProgress",
        label: "",
        formatter: "formatReadProgress"
      },
      {
        type: "time",
        field: "readTime",
        label: "",
        formatter: "formatReadTime"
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
        field: "genre",
        label: "类型",
        formatter: undefined
      },
      {
        field: "publisher",
        label: "出版社",
        formatter: undefined
      },
      {
        field: "series",
        label: "丛书",
        formatter: undefined
      },
      {
        field: "translator",
        label: "译者",
        formatter: undefined
      },
      {
        field: "publishDate",
        label: "出版日期",
        formatter: undefined
      },
      {
        field: "isbn",
        label: "ISBN",
        formatter: undefined
      },
      {
        field: "language",
        label: "语言",
        formatter: undefined
      },
      {
        field: "volume",
        label: "卷号",
        formatter: undefined
      },
      {
        field: "publishYear",
        label: "出版年份",
        formatter: undefined
      },
      {
        field: "resourcePath",
        label: "小说路径",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "readProgress",
        label: "阅读进度",
        formatter: undefined,
        defaultValue: "0%"
      },
      {
        field: "readTime",
        label: "阅读时长",
        formatter: "formatPlayTime",
        defaultValue: "0 分钟"
      },
      {
        field: "lastRead",
        label: "最后阅读",
        formatter: "formatLastPlayed",
        defaultValue: "从未阅读"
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
        key: "read",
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
        label: "删除小说",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "author", "genre", "tags", "resourcePath", "coverPath", "publishYear"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未阅读",
      justAccessed: "刚刚",
      accessAction: "阅读",
      yesterdayAccessed: "昨天"
    }
  }

  static override getDefaultIcon(): string {
    return "./cover-placeholder.svg"
  }

  get lastRead(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "novel",
      name: this.name.value || "",
      description: this.description.value || "",
      author: this.author.value || "",
      genre: this.genre.value || "",
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
      resourcePath: this.resourcePath.value || "",
      coverPath: this.coverPath.value || "",
      publishYear: this.publishYear.value || "",
      visitedSessions: Array.isArray(this.visitedSessions.value) ? [...this.visitedSessions.value] : [],
      addedDate: this.addedDate.value || "",
      rating: this.rating.value || 0,
      comment: this.comment.value || "",
      isFavorite: this.isFavorite.value || false,
      storageBinding: this.storageBinding.value ?? null,
      parentFolderId: this.parentFolderId.value ?? null,
      epubLocation: this.epubLocation.value || "",
      readProgress: this.readProgress.value ?? 0,
      currentPage: this.currentPage.value ?? 0,
      currentChapter: this.currentChapter.value ?? 0,
      readTime: this.readTime.value ?? 0,
      totalWords: this.totalWords.value ?? 0,
      totalChars: this.totalChars.value ?? 0,
      encoding: this.encoding.value || "auto",
      textFileFingerprint: this.textFileFingerprint.value ?? null,
      publisher: this.publisher.value || "",
      series: this.series.value || "",
      translator: this.translator.value || "",
      publishDate: this.publishDate.value || "",
      isbn: this.isbn.value || "",
      language: this.language.value || "",
      volume: this.volume.value || "",
    }
    return JSON.parse(JSON.stringify(data))
  }
}
