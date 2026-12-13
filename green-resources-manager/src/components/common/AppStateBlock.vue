<template>
  <div
    class="app-state-block"
    :class="`app-state-block--${state}`"
    :role="role"
  >
    <img
      v-if="illustration"
      :src="illustration"
      alt=""
      aria-hidden="true"
      class="app-state-block__illustration"
    />
    <AppIcon
      v-else
      :name="resolvedIcon"
      decorative
      :size="iconSize"
      class="app-state-block__icon"
    />
    <span v-if="state === 'empty'" class="app-state-block__theme-mark" aria-hidden="true" />
    <h3 v-if="title" class="app-state-block__title">{{ title }}</h3>
    <p v-if="description" class="app-state-block__desc">{{ description }}</p>
    <button
      v-if="actionLabel"
      type="button"
      class="btn app-state-block__action"
      :disabled="busy"
      @click="onAction"
    >{{ actionLabel }}</button>
  </div>
</template>

<script lang="ts">
/**
 * AppStateBlock — 主题无关的页面状态块（loading / error / empty 三态）
 *
 * - 三态切换只改变结构语义（role / 默认图标 / 文案），不绑定任何页面业务。
 * - 图标统一走 AppIcon（受信图标注册表），装饰图标 aria-hidden；
 *   title / description 一律用文本插值渲染，不把任意字符串当作 HTML/SVG 输出。
 * - 重试按钮为显式文字按钮（actionLabel），点击 emit('action') 一次；
 *   busy 时禁用，防止重复触发。
 * - 样式只引用设计令牌（tokens.css），浅色/深色/custom 模式自动跟随。
 */
import { defineComponent, computed, watch, onScopeDispose } from 'vue'
import AppIcon from './AppIcon.vue'
import { getThemePackRef, acquireThemeAssets } from '../../composables/themeAssets/useThemeAssets'
import { resolveThemeEmptyState, themePackForAppearance } from '../../utils/themeRuntime'
import type { BuiltinThemePack } from '../../utils/themeAssetIndex'

type StateBlockKind = 'loading' | 'error' | 'empty'

const DEFAULT_ICON: Record<StateBlockKind, string> = {
  loading: 'spinner',
  error: 'x-circle',
  empty: 'folder-open',
}

export default defineComponent({
  name: 'AppStateBlock',
  components: { AppIcon },
  props: {
    /** 状态种类：loading / error / empty */
    state: { type: String as () => StateBlockKind, required: true },
    /** 可选标题（文本插值渲染，安全） */
    title: { type: String, default: '' },
    /** 可选说明（文本插值渲染，安全） */
    description: { type: String, default: '' },
    /** 覆盖默认状态图标（受信 AppIcon 键） */
    icon: { type: String, default: '' },
    /** 图标尺寸（数字或 ICON_SIZE_MAP 键） */
    iconSize: { type: [Number, String], default: 40 },
    /** 重试/动作按钮文字（显式文字，不用图标冒充） */
    actionLabel: { type: String, default: '' },
    /** 动作进行中：禁用按钮，防止重复提交 */
    busy: { type: Boolean, default: false },
    /**
     * 空状态插画语义键（受限白名单：library/search/favorites/offline/import/error/folder/filter）。
     * 内部只经 resolveThemeEmptyState(themeId, semantic) 解析为受信主题资产路径，
     * 不接受任意 URL / 绝对路径 / 协议；非法语义、缺失资产或解析为 null 时仅隐藏插画，
     * title / description / actionLabel / role 不受影响。
     */
    illustrationSemantic: { type: String, default: '' },
    /**
     * 显式主题包 ID（缺省跟随全局主题）。显式模式不持有隐式主题租约；
     * 经 themePackForAppearance 归一化（非法值回退 'a'），不参与任意 URL / 路径拼接。
     */
    themeId: { type: String, default: '' },
  },
  emits: ['action'],
  setup(props) {
    // Round 5A B6：只读响应式主题引用（纯读，不 acquire、不注册监听）
    const themePackRef = getThemePackRef()
    // 隐式主题模式持有的租约（幂等 disposer；显式模式不持有）
    let releaseLease: (() => void) | null = null

    const role = computed<'status' | 'alert'>(() =>
      props.state === 'error' ? 'alert' : 'status',
    )
    const resolvedIcon = computed<string>(() => {
      if (props.icon) return props.icon
      return DEFAULT_ICON[props.state] ?? DEFAULT_ICON.empty
    })

    // 显式 themeId 优先（经 themePackForAppearance 归一化，非法回退 a）；缺省跟随全局主题 ref。
    // 该 computed 在 getter 内只读，不 acquire、不注册。
    const resolvedPack = computed<BuiltinThemePack>(() =>
      props.themeId === undefined || props.themeId === null || props.themeId === ''
        ? themePackRef.value
        : themePackForAppearance(props.themeId),
    )

    // 只接受受限语义键；非法 / 缺失资产 / 解析 null → 模板不渲染插画（AppIcon 保留）
    const illustration = computed<string | null>(() =>
      resolveThemeEmptyState(resolvedPack.value, props.illustrationSemantic),
    )

    // 动态租约：进入隐式模式且无 lease 时 acquire；离开隐式模式时释放并清空。
    // 支持 初始隐式 / 初始显式 / 显式 → undefined / undefined → 显式 四种切换；
    // 不在 watch 回调内调用带 onScopeDispose 的 useThemePack()。
    watch(
      () => props.themeId,
      () => {
        const implicit =
          props.themeId === undefined || props.themeId === null || props.themeId === ''
        if (implicit) {
          if (!releaseLease) releaseLease = acquireThemeAssets() // 幂等：已有 lease 不重复
        } else {
          if (releaseLease) {
            releaseLease()
            releaseLease = null
          }
        }
      },
      { immediate: true },
    )

    // 组件卸载 / scope 销毁时释放当前持有的租约（恰好一次；disposer 幂等防重复）
    onScopeDispose(() => {
      if (releaseLease) {
        releaseLease()
        releaseLease = null
      }
    })

    return { role, resolvedIcon, illustration, resolvedPack }
  },
  methods: {
    onAction() {
      this.$emit('action')
    },
  },
})
</script>

<style scoped>
.app-state-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-2xl) var(--spacing-lg);
  text-align: center;
  color: var(--text-secondary);
  min-width: 0;
}

.app-state-block__theme-mark { display: none; }

.app-state-block__icon {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.app-state-block__illustration {
  width: 120px;
  max-width: 70%;
  height: auto;
  flex-shrink: 0;
  opacity: 0.85;
  /* 装饰性静态插画：无持续动画，天然满足 prefers-reduced-motion */
}

.app-state-block--error .app-state-block__icon {
  color: var(--status-error);
}

.app-state-block__title {
  margin: 0;
  font-size: var(--font-size-card-title);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  max-width: 100%;
}

.app-state-block__desc {
  margin: 0;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-tertiary);
  overflow-wrap: anywhere;
  max-width: 100%;
}

.app-state-block__action {
  margin-top: var(--spacing-sm);
}

.app-state-block--loading .app-state-block__icon {
  animation: app-state-block-spin 1s linear infinite;
}

@keyframes app-state-block-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .app-state-block--loading .app-state-block__icon {
    animation: none;
  }
}
</style>
