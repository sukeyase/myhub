<script lang="ts">
/**
 * AppIcon — 正式 UI 唯一功能图标渲染入口（第 21 阶段 Round 2A）
 *
 * - name 先经受信图标注册表解析（iconRegistry.resolveIconKey），未知值回退 placeholder。
 * - SVG 图形只来自应用内置注册表（icon-data.json），通过 render 函数构建 VNode，
 *   不通过模板指令注入未验证的 HTML。
 * - size 只允许安全数字或预定义尺寸（ICON_SIZE_MAP），非法值回退默认 20。
 * - 装饰图标（decorative 或未提供 label）默认 aria-hidden="true"；
 *   提供 label 时输出 role="img" + aria-label。
 * - 组件本身不含硬编码主题颜色，一律 currentColor。
 */
import { defineComponent, h, computed } from 'vue'
import {
  resolveIconKey,
  getCategoryIconNodes,
  categoryIconVariant,
  resolveIconSize,
  getIconDefinition,
  isIconRenderingEnabled,
  PLACEHOLDER_ICON_KEY,
  type IconDefinition,
  type IconSvgNode,
  DEFAULT_ICON_SIZE,
} from '../../utils/iconRegistry'

export default defineComponent({
  name: 'AppIcon',
  inheritAttrs: false,
  props: {
    /** 图标键 / 遗留值（icon:<key>、Emoji、别名等），组件内部统一解析 */
    name: { type: [String, Number], default: '' },
    /** 渲染尺寸（数字或 ICON_SIZE_MAP 预定义键），非法值回退默认 */
    size: { type: [Number, String], default: DEFAULT_ICON_SIZE },
    /** 可访问名称（提供时输出 role="img" + aria-label） */
    label: { type: String, default: '' },
    /** 装饰图标（仅 aria-hidden） */
    decorative: { type: Boolean, default: false },
    /** Only category standard details may use the existing semantic accent token. */
    themed: { type: Boolean, default: false },
  },
  setup(props, { attrs }) {
    // 渲染开关关闭时回退 placeholder（非 Emoji 安全回退）
    const resolvedKey = computed(() =>
      isIconRenderingEnabled() ? resolveIconKey(props.name) : PLACEHOLDER_ICON_KEY,
    )
    const def = computed<IconDefinition>(() => getIconDefinition(resolvedKey.value))
    const iconSize = computed<number>(() => resolveIconSize(props.size))

    function nodeToVNode(node: IconSvgNode): ReturnType<typeof h> {
      return h(node.tag, { ...node.attrs }, (node.children ?? []).map(nodeToVNode))
    }

    return () => {
      const d = def.value
      const renderSize = iconSize.value
      const isStroke = d.mode === 'stroke'
      const isFill = d.mode === 'fill'

      const svgAttrs: Record<string, unknown> = {
        class: ['app-icon', `app-icon--${resolvedKey.value}`],
        xmlns: 'http://www.w3.org/2000/svg',
        viewBox: '0 0 24 24',
        width: renderSize,
        height: renderSize,
        fill: isFill ? 'currentColor' : isStroke ? 'none' : undefined,
        stroke: isStroke ? 'currentColor' : undefined,
        'stroke-width': isStroke ? (d.categoryOptical && categoryIconVariant(renderSize) === 'compact' ? 2 : 1.8) : undefined,
        'stroke-linecap': isStroke ? 'round' : undefined,
        'stroke-linejoin': isStroke ? 'round' : undefined,
        'data-icon-key': resolvedKey.value,
        ...(d.categoryOptical ? { 'data-category-variant': categoryIconVariant(renderSize), 'data-logical-size': renderSize } : {}),
      }

      // 可访问性：decorative 强制 aria-hidden；即使同时传入 label，也不输出 role/aria-label
      if (props.decorative) {
        svgAttrs['aria-hidden'] = 'true'
      } else if (props.label) {
        svgAttrs.role = 'img'
        svgAttrs['aria-label'] = props.label
      } else {
        svgAttrs['aria-hidden'] = 'true'
      }

      // 只透传明确允许的 class / style / data-testid；其余调用方 attrs
      // （文本注入、资源引用、事件、可访问性、几何属性等）一律丢弃，
      // 保证组件内部属性完全受控。
      const userClass = attrs.class
      if (userClass) {
        const cls = svgAttrs.class as string[]
        if (Array.isArray(userClass)) {
          cls.push(...userClass.map((c) => String(c)))
        } else if (typeof userClass === 'object' && userClass !== null) {
          for (const ck of Object.keys(userClass)) {
            if (userClass[ck]) cls.push(ck)
          }
        } else {
          cls.push(String(userClass))
        }
      }
      for (const key of Object.keys(attrs)) {
        if (key === 'class') continue // class 已合并进 class 数组
        // Preserve the sidebar's diagnostic theme marker without forwarding arbitrary attrs.
        if (d.categoryOptical && key === 'data-theme-pack' &&
            typeof attrs[key] === 'string' && ['a', 'b', 'd'].includes(attrs[key] as string)) {
          svgAttrs[key] = attrs[key]
        }
        if (key === 'style' || key === 'data-testid') {
          svgAttrs[key] = attrs[key]
        }
      }

      return h('svg', svgAttrs, getCategoryIconNodes(resolvedKey.value, renderSize, props.themed).map(nodeToVNode))
    }
  },
})
</script>
