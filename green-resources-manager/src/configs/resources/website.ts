import { BaseResources } from './base/ResourcesDataBase'
import { ResourceField } from './base/ResourceField'
import {
  FormField_Tags,
  FormField_Text,
  FormField_Textarea,
} from './base/FormField'
import { cloneOpenWithJsonValue } from '../../utils/resourceOpenWithSerialization'

/** Resource fields, presentation metadata, and persistence for Website. */
export class Website extends BaseResources {
  resourceType = new ResourceField<string>({
    saveable: true,
    defaultValue: "website",
  })

  name = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("网站名称", false),
  })

  description = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Textarea("网站描述", false),
  })

  resourcePath = new ResourceField<string>({
    saveable: true,
    editType: new FormField_Text("网站URL", true),
  })

  favicon = new ResourceField<string>({
    saveable: true,
    defaultValue: "",
  })

  coverPath = new ResourceField<string>({
    saveable: true,
    defaultValue: "",
  })

  openWith = new ResourceField<unknown>({
    saveable: true,
    defaultValue: null,
  })

  tags = new ResourceField<string[]>({
    saveable: true,
    editType: new FormField_Tags("网站标签", false),
  })

  visitedSessions = new ResourceField<string[]>({
    saveable: true,
    defaultValue: [],
  })

  static acceptedExtensions = [".url", ".webloc", ".html", ".htm"]

  static editDialogConfig = {
    addTitle: "添加网站",
    editTitle: "编辑网站"
  }

  static contextMenuItems = [
    {
      key: "detail",
      icon: "icon:eye",
      label: "查看详情"
    },
    {
      key: "visit",
      icon: "icon:link",
      label: "访问网站"
    },
    {
      key: "refresh-favicon",
      icon: "icon:refresh",
      label: "刷新图标"
    },
    {
      key: "edit",
      icon: "icon:edit",
      label: "编辑信息"
    },
    {
      key: "delete",
      icon: "icon:trash",
      label: "删除网站"
    }
  ]

  static actionConfig = {
    key: "visit",
    icon: "icon:website",
    label: "访问网站",
    handlerName: "openWebsite"
  }

  static cardDisplayConfig = {
    title: "name",
    subtitle: "description",
    tags: "tags",
    maxTags: 3,
    badge: {
      field: "visitCount",
      render: (value: any) => value ? `${value} 次访问` : ''
    },
    stats: [
      {
        type: "count",
        field: "visitCount",
        label: "访问",
        formatter: "formatViewCount"
      },
      {
        type: "date",
        field: "lastVisited",
        label: "",
        formatter: "formatLastPlayed",
        hideWhenEmpty: true
      }
    ]
  }

  static detailPanelConfig = {
    checkFileExists: false,
    title: {
      field: "name",
      formatter: undefined
    },
    objectiveInfo: [
      {
        field: "resourcePath",
        label: "网站URL",
        formatter: undefined
      }
    ],
    dataRecords: [
      {
        field: "visitCount",
        label: "访问次数",
        formatter: undefined,
        defaultValue: "0 次"
      },
      {
        field: "lastVisited",
        label: "最后访问",
        formatter: "formatLastPlayed",
        defaultValue: "从未访问"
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
        key: "visit",
        icon: "icon:link",
        label: "访问网站",
        class: "btn-play"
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
        label: "删除网站",
        class: "btn-remove"
      }
    ]
  }

  static override getScrapableFieldKeys(): string[] {
    return ["resourceType", "name", "description", "resourcePath", "tags"]
  }

  static override getDisplayTexts() {
    return {
      neverAccessed: "从未访问",
      justAccessed: "刚刚",
      accessAction: "访问",
      yesterdayAccessed: "昨天"
    }
  }

  static override getDefaultIcon(): string {
    return "./cover-placeholder.svg"
  }

  get lastVisited(): string | null {
    const sessions = this.visitedSessions.value
    if (!Array.isArray(sessions) || sessions.length === 0) return null
    return sessions[sessions.length - 1]
  }

  get visitCount(): number {
    return Array.isArray(this.visitedSessions.value) ? this.visitedSessions.value.length : 0
  }

  getSaveData(): Record<string, any> {
    const data: Record<string, any> = {
      id: this.id.value || this.id.defaultValue || '',
      resourceType: this.resourceType.value || this.resourceType.defaultValue || "website",
      name: this.name.value || "",
      description: this.description.value || "",
      resourcePath: this.resourcePath.value || "",
      favicon: this.favicon.value || "",
      coverPath: this.coverPath.value || "",
      openWith: cloneOpenWithJsonValue(this.openWith.value ?? null),
      tags: Array.isArray(this.tags.value) ? [...this.tags.value] : [],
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
