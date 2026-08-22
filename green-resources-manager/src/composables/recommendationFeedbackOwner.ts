/**
 * 推荐反馈单一所有者 helper（Phase 19 Round 3 v2）
 *
 * HomeView / GenericResourceView 与测试共用同一实现。
 * - 成功：调用 refresh 恰一次
 * - 失败：refresh 零次 + 显示公开 feedbackSaveFailed
 */
import { feedbackService } from './recommendationFeedbackService'
import notify from '../utils/NotificationService'
import i18n from '../locales'

export function handleFeedbackDismiss(entityKey: string, refresh: () => void): void {
  const r = feedbackService.dismissEntityKey(entityKey)
  if (r.ok) refresh()
  else notify.toast('error', i18n.global.t('recommendation.feedbackSaveFailed') as string, '')
}

export function handleFeedbackReduceTag(tag: string, refresh: () => void): void {
  const r = feedbackService.reduceTag(tag, 0.5)
  if (r.ok) refresh()
  else notify.toast('error', i18n.global.t('recommendation.feedbackSaveFailed') as string, '')
}

export function handleFeedbackClear(refresh: () => void): void {
  const r = feedbackService.clearFeedback()
  if (r.ok) refresh()
  else notify.toast('error', i18n.global.t('recommendation.feedbackSaveFailed') as string, '')
}
