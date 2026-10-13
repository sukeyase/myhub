import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import HelpView from '../../pages/HelpView.vue'
import { getCurrentLanguage, setLanguage } from '../../locales'

type LocaleCase = {
  locale: 'zh-CN' | 'zh-TW' | 'en' | 'ja'
  originalSteps: readonly [string, string]
  actionLabels: readonly [string, string]
  creationSignals: readonly string[]
  exclusionSignals: readonly string[]
  inspectionSignals: readonly string[]
  forbiddenClaims: readonly string[]
}

const LOCALE_CASES: readonly LocaleCase[] = [
  {
    locale: 'zh-CN',
    originalSteps: [
      '在用户资料页修改昵称；保存失败时查看提示并重试。',
      '设置页可调整应用已提供的偏好。',
    ],
    actionLabels: ['打开用户资料', '打开设置'],
    creationSignals: [
      '设置 → 常规',
      '备份与校验',
      '数据库快照',
      '成功后',
      '打开该次备份目录',
      '仅含管理数据库',
      '资源记录',
      '分类',
      '标签',
    ],
    exclusionSignals: ['不包含', '原始媒体', '封面', '截图', '旁路文件', '另行保管'],
    inspectionSignals: [
      '只校验',
      '不会覆盖当前数据库',
      '目前尚未提供执行恢复',
      '取消或失败',
      '页面反馈',
      '不要手工替换运行中的数据库',
    ],
    forbiddenClaims: ['一键恢复', '迁移旧库', '自动回退', '跨重启恢复', '永久不恢复'],
  },
  {
    locale: 'zh-TW',
    originalSteps: [
      '在使用者資料頁修改暱稱；儲存失敗時查看提示並重試。',
      '設定頁可調整應用程式目前提供的偏好。',
    ],
    actionLabels: ['開啟使用者資料', '開啟設定'],
    creationSignals: [
      '設定 → 一般',
      '備份與驗證',
      '資料庫快照',
      '成功後',
      '開啟該次備份資料夾',
      '僅含管理資料庫',
      '資源記錄',
      '分類',
      '標籤',
    ],
    exclusionSignals: ['不包含', '原始媒體', '封面', '截圖', '旁路檔案', '另行保管'],
    inspectionSignals: [
      '只進行驗證',
      '不會覆蓋目前資料庫',
      '目前尚未提供執行還原',
      '取消或失敗',
      '頁面訊息',
      '不要手動替換執行中的資料庫',
    ],
    forbiddenClaims: ['一鍵還原', '移轉舊資料庫', '自動回退', '跨重新啟動還原', '永久不還原'],
  },
  {
    locale: 'en',
    originalSteps: [
      'Change your nickname on User Profile. If saving fails, follow the message and retry.',
      'Settings lists the preferences currently available.',
    ],
    actionLabels: ['Open User Profile', 'Open Settings'],
    creationSignals: [
      'Settings → General',
      'Back up and verify',
      'database snapshot',
      'After success',
      'open that backup’s folder',
      'contains only the management database’s',
      'resource records',
      'categories',
      'tags',
    ],
    exclusionSignals: ['excludes original media', 'covers', 'screenshots', 'sidecar files', 'separately'],
    inspectionSignals: [
      'only verifies',
      'does not overwrite the current database',
      'Restore is not currently available',
      'If canceled or an operation fails',
      'on-screen feedback',
      'do not manually replace the running database',
    ],
    forbiddenClaims: [
      'one-click restore',
      'migrate the old database',
      'automatic rollback',
      'restore across restarts',
      'permanently unavailable',
    ],
  },
  {
    locale: 'ja',
    originalSteps: [
      'ユーザープロフィールでニックネームを変更します。失敗時は案内を確認して再試行してください。',
      '設定ではアプリに用意されている項目を調整できます。',
    ],
    actionLabels: ['ユーザープロフィールを開く', '設定を開く'],
    creationSignals: [
      '設定 → 一般',
      'バックアップと検証',
      'データベーススナップショット',
      '作成後',
      'バックアップフォルダーを開けます',
      '管理データベース',
      'のみが含まれます',
      'リソース記録',
      'カテゴリ',
      'タグ',
    ],
    exclusionSignals: [
      '元のメディア',
      'カバー',
      'スクリーンショット',
      'サイドカーファイル',
      '含まれません',
      '別途保管',
    ],
    inspectionSignals: [
      '検証だけ',
      '現在のデータベースは上書きしません',
      '現在まだ提供されていません',
      'キャンセルまたは失敗',
      '画面の案内に従い',
      '実行中のデータベースを手動で置き換えない',
    ],
    forbiddenClaims: ['ワンクリック復元', '旧データベースの移行', '自動ロールバック', '再起動後の復元', '永久に提供しません'],
  },
]

it.each(LOCALE_CASES)(
  '$locale renders the five Help steps and keeps snapshot guidance inspection-only',
  async (localeCase) => {
    const previousLocale = getCurrentLanguage()
    const previousStoredLanguage = localStorage.getItem('app-language')
    const previousDocumentLanguage = document.documentElement.getAttribute('lang')
    const previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const host = document.createElement('div')
    const apiAccesses: string[] = []
    let unmount: (() => void) | undefined

    try {
      document.body.appendChild(host)
      setLanguage(localeCase.locale)
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        enumerable: previousElectronApiDescriptor?.enumerable ?? false,
        get: () => {
          apiAccesses.push('electronAPI')
          return undefined
        },
      })

      const wrapper = mount(HelpView, { attachTo: host })
      unmount = () => wrapper.unmount()

      expect(wrapper.findAll('button.grm-help-view__guide-toggle')).toHaveLength(6)
      const principles = wrapper.findAll('.grm-help-view__principle')
      expect(principles).toHaveLength(3)
      expect(principles.every((principle) => (
        principle.find('.grm-help-view__principle-title').text().trim().length > 0
        && principle.find('.grm-help-view__principle-body').text().trim().length > 0
      ))).toBe(true)

      const disclosure = wrapper.find('#grm-help-guide-toggle-profileAndSettings')
      const panel = wrapper.find<HTMLDivElement>('#grm-help-guide-panel-profileAndSettings')
      expect(disclosure.attributes('aria-expanded')).toBe('false')
      expect(disclosure.attributes('aria-controls')).toBe('grm-help-guide-panel-profileAndSettings')
      expect(panel.element.style.display).toBe('none')

      await disclosure.trigger('click')
      expect(disclosure.attributes('aria-expanded')).toBe('true')
      expect(panel.element.style.display).not.toBe('none')
      expect(panel.findAll('ol.grm-help-view__steps')).toHaveLength(1)
      const steps = panel.findAll('.grm-help-view__steps > li').map((step) => step.text())
      expect(steps).toHaveLength(5)
      expect(steps.slice(0, 2)).toEqual(localeCase.originalSteps)

      const backupEntry = steps[2] ?? ''
      for (const signal of localeCase.creationSignals) expect(backupEntry).toContain(signal)

      const exclusions = steps[3] ?? ''
      for (const signal of localeCase.exclusionSignals) expect(exclusions).toContain(signal)

      const verification = steps[4] ?? ''
      for (const signal of localeCase.inspectionSignals) expect(verification).toContain(signal)
      for (const forbiddenClaim of localeCase.forbiddenClaims) {
        expect(steps.join(' ').toLocaleLowerCase(localeCase.locale)).not.toContain(
          forbiddenClaim.toLocaleLowerCase(localeCase.locale),
        )
      }

      const actions = panel.findAll('button.grm-help-view__action')
      expect(actions.map((action) => action.text())).toEqual(localeCase.actionLabels)
      await actions[1]?.trigger('click')
      expect(wrapper.emitted('navigate')).toEqual([['settings']])
      expect(apiAccesses).toEqual([])
    } finally {
      const cleanupFailures: unknown[] = []
      const cleanups = [
        () => unmount?.(),
        () => host.remove(),
        () => {
          if (previousElectronApiDescriptor) {
            Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
          } else {
            Reflect.deleteProperty(window, 'electronAPI')
          }
        },
        () => setLanguage(previousLocale),
        () => {
          if (previousStoredLanguage === null) localStorage.removeItem('app-language')
          else localStorage.setItem('app-language', previousStoredLanguage)
          if (previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
          else document.documentElement.setAttribute('lang', previousDocumentLanguage)
        },
      ]
      for (const cleanup of cleanups) {
        try {
          cleanup()
        } catch (error) {
          cleanupFailures.push(error)
        }
      }
      if (cleanupFailures.length > 0) {
        throw new Error(`Help fixture cleanup failed: ${String(cleanupFailures[0])}`)
      }
    }
  },
)
