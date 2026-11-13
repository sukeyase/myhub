import type { App } from 'vue'
import FunButton from '../components/common/AppButton.vue'
import FunTag from '../components/common/AppTag.vue'
import FunSwitch from '../components/common/AppSwitch.vue'
import FunSlider from '../components/common/AppSlider.vue'
import FunInput from '../components/common/AppInput.vue'
import FunRate from '../components/common/AppRating.vue'
import FunTagInput from '../components/common/AppTagInput.vue'
import FunTextarea from '../components/common/AppTextarea.vue'
import FunSelect from '../components/common/AppSelect.vue'
import FunCard from '../components/common/AppCard.vue'
import FunEmptyState from '../components/common/AppEmptyState.vue'
import FunStatistic from '../components/common/AppStatistic.vue'
import FunAchievementItem from '../components/common/AppAchievementItem.vue'
import FunPagination from '../components/common/AppPagination.vue'
import FunGrid from '../components/common/AppGrid.vue'
import FunAlert from '../components/common/AppAlert.vue'
import FunConfirmDialog from '../components/common/AppConfirmDialog.vue'
import FunModal from '../components/common/AppModal.vue'
import FunNotification from '../components/common/AppToastHost.vue'
import FunContextMenu from '../components/common/AppContextMenu.vue'

const controls = {
  'fun-button': FunButton,
  'fun-tag': FunTag,
  'fun-switch': FunSwitch,
  'fun-slider': FunSlider,
  'fun-input': FunInput,
  'fun-rate': FunRate,
  'fun-tag-input': FunTagInput,
  'fun-textarea': FunTextarea,
  'fun-select': FunSelect,
  'fun-card': FunCard,
  'fun-empty-state': FunEmptyState,
  'fun-statistic': FunStatistic,
  'fun-achievement-item': FunAchievementItem,
  'fun-pagination': FunPagination,
  'fun-grid': FunGrid,
  'fun-alert': FunAlert,
  'fun-confirm-dialog': FunConfirmDialog,
  'fun-modal': FunModal,
  'fun-notification': FunNotification,
  'fun-context-menu': FunContextMenu,
}

export function install(app: App) {
  for (const [name, component] of Object.entries(controls)) app.component(name, component)
}

export { FunInput, FunSelect, FunStatistic, FunTagInput, FunTextarea }
export default { install }
