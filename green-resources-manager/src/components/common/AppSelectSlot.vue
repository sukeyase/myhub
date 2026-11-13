<script lang="ts">
import {
  cloneVNode, defineComponent, Fragment, getCurrentInstance, h, isVNode, nextTick,
  onBeforeUnmount, onMounted, onUpdated, ref, type PropType, type VNode,
} from 'vue'
import AppIcon from './AppIcon.vue'

type Choice = string | number | object | null
type OptionProps = { value: Choice; label?: string; disabled?: boolean | '' }
type SlottedOption = VNode & { props: OptionProps }
type Direction = 'up' | 'down'

const viewportInset = 8
const popupGap = 6
const heightLimit = 240
const minimumPopupHeight = 50

function collectOptions(nodes: unknown[]): SlottedOption[] {
  const choices: SlottedOption[] = []
  for (const node of nodes) {
    if (!isVNode(node)) continue
    if (node.type === Fragment && Array.isArray(node.children)) {
      choices.push(...collectOptions(node.children))
    } else if (node.props && 'value' in node.props) {
      choices.push(node as SlottedOption)
    }
  }
  return choices
}

function clippingInterval(element: HTMLElement) {
  let top = viewportInset
  let bottom = window.innerHeight - viewportInset
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (!/^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowY || style.overflow)) continue
    const innerTop = parent.getBoundingClientRect().top + parent.clientTop
    top = Math.max(top, innerTop)
    bottom = Math.min(bottom, innerTop + parent.clientHeight)
  }
  return { top, bottom }
}

function isEnabled(option: SlottedOption): boolean {
  return option.props.disabled !== true && option.props.disabled !== ''
}

export default defineComponent({
  name: 'FunSelectSlot',
  inheritAttrs: false,
  props: {
    modelValue: { type: [String, Number, Object] as PropType<Choice>, default: null },
    placeholder: String,
    disabled: Boolean,
  },
  emits: {
    'update:modelValue': (_value: Choice) => true,
    change: (_value: Choice) => true,
  },
  setup(props, { slots, attrs, emit }) {
    const root = ref<HTMLElement | null>(null)
    const field = ref<HTMLInputElement | null>(null)
    const menu = ref<HTMLUListElement | null>(null)
    const open = ref(false)
    const cursor = ref(-1)
    const side = ref<Direction>('down')
    const maxHeight = ref(heightLimit)
    const listId = 'myhub-choice-' + getCurrentInstance()!.uid
    let choices: SlottedOption[] = []
    let searchText = ''
    let searchTimeout: ReturnType<typeof setTimeout> | undefined

    function clearSearch() {
      searchText = ''
      clearTimeout(searchTimeout)
    }

    function close() {
      open.value = false
      clearSearch()
    }

    function measure() {
      if (!open.value || !root.value || !menu.value) return
      const anchor = root.value.getBoundingClientRect()
      if (!anchor.height) return

      const { top, bottom } = clippingInterval(root.value)
      const above = anchor.top - top - popupGap
      const below = bottom - anchor.bottom - popupGap
      const desired = Math.min(heightLimit, menu.value.scrollHeight + 2)
      const direction = below < desired && above > below ? 'up' : 'down'
      const available = direction === 'up' ? above : below

      if (anchor.bottom <= top || anchor.top >= bottom || available < Math.min(minimumPopupHeight, desired)) {
        close()
        return
      }

      side.value = direction
      maxHeight.value = Math.min(heightLimit, available)
    }

    function scrollCursor() {
      void nextTick(() => {
        const list = menu.value
        const current = list?.querySelector<HTMLElement>('.is-active')
        if (!list || !current) return
        const bottom = current.offsetTop + current.offsetHeight
        if (current.offsetTop < list.scrollTop) list.scrollTop = current.offsetTop
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
      })
    }

    function setCursor(index: number) {
      cursor.value = index
      scrollCursor()
    }

    function enabledIndices() {
      return choices.flatMap((option, index) => isEnabled(option) ? [index] : [])
    }

    function show(preferred: 'selected' | 'first' | 'last' = 'selected', reverse = false) {
      if (props.disabled) return
      const enabled = enabledIndices()
      const first = enabled[0] ?? -1
      const last = enabled[enabled.length - 1] ?? -1
      const selected = enabled.find(index => choices[index]!.props.value === props.modelValue)
      side.value = 'down'
      maxHeight.value = heightLimit
      open.value = true
      setCursor(preferred === 'first' ? first : preferred === 'last' ? last : selected ?? (reverse ? last : first))
    }

    function commit(index: number) {
      const option = choices[index]
      if (!open.value || props.disabled || !option || !isEnabled(option)) return
      const value = option.props.value
      close()
      emit('update:modelValue', value)
      emit('change', value)
      field.value?.focus()
    }

    function move(step: number) {
      const enabled = enabledIndices()
      if (!enabled.length) return
      const current = enabled.indexOf(cursor.value)
      if (current < 0) {
        setCursor(step > 0 ? enabled[0]! : enabled[enabled.length - 1]!)
      } else {
        setCursor(enabled[(current + step + enabled.length) % enabled.length]!)
      }
    }

    function onKey(event: KeyboardEvent) {
      const key = event.key
      if (key === 'Tab') {
        close()
        return
      }
      if (key === 'Escape') {
        if (open.value) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        return
      }
      if (props.disabled || event.isComposing) return

      const navigation = key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End'
      const activation = key === 'Enter' || key === ' '
      if (navigation || activation) {
        event.preventDefault()
        if (!open.value) {
          show(key === 'Home' ? 'first' : key === 'End' ? 'last' : 'selected', key === 'ArrowUp')
        } else if (activation) {
          commit(cursor.value)
        } else if (key === 'Home' || key === 'End') {
          const enabled = enabledIndices()
          setCursor((key === 'Home' ? enabled[0] : enabled[enabled.length - 1]) ?? -1)
        } else {
          move(key === 'ArrowDown' ? 1 : -1)
        }
        return
      }

      if (key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return
      event.preventDefault()
      if (!open.value) show()
      searchText += key.toLocaleLowerCase()
      clearTimeout(searchTimeout)
      searchTimeout = setTimeout(clearSearch, 600)
      const found = choices.findIndex(option =>
        isEnabled(option) && String(option.props.label ?? '').toLocaleLowerCase().startsWith(searchText),
      )
      if (found >= 0) setCursor(found)
    }

    function reposition(event: Event) {
      if (event.target === menu.value) return
      measure()
      if (open.value) scrollCursor()
    }

    function outside(event: MouseEvent) {
      if (!root.value?.contains(event.target as Node)) close()
    }

    onMounted(() => {
      document.addEventListener('click', outside)
      window.addEventListener('resize', reposition)
      window.addEventListener('scroll', reposition, true)
    })
    onUpdated(() => {
      if (props.disabled && open.value) close()
      else measure()
    })
    onBeforeUnmount(() => {
      document.removeEventListener('click', outside)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
      clearSearch()
    })

    return () => {
      choices = collectOptions(slots.default?.() ?? [])
      const selected = choices.find(option => option.props.value === props.modelValue)
      const value = props.modelValue
      const label = selected?.props.label ?? (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
      const { class: customClass, style, ...fieldAttrs } = attrs
      const active = choices[cursor.value]
      const activeId = open.value && active && isEnabled(active) ? listId + '-' + cursor.value : undefined

      return h('div', {
        ref: root,
        class: ['fun-select', customClass],
        style,
        onFocusout: (event: FocusEvent) => {
          if (!root.value?.contains(event.relatedTarget as Node | null)) close()
        },
      }, [
        h('div', {
          class: 'select-trigger',
          onClick: () => {
            if (props.disabled) return
            field.value?.focus()
            if (open.value) close()
            else show()
          },
        }, [
          h('input', {
            ...fieldAttrs, ref: field, type: 'text', readonly: true, disabled: props.disabled,
            value: label, placeholder: props.placeholder, role: 'combobox',
            'aria-autocomplete': 'none', 'aria-haspopup': 'listbox', 'aria-controls': listId,
            'aria-expanded': String(open.value), 'aria-activedescendant': activeId, onKeydown: onKey,
          }),
          h('span', { class: 'select-chevron', 'aria-hidden': 'true' }, [
            h(AppIcon, { name: 'chevron-down', decorative: true, size: 16 }),
          ]),
        ]),
        open.value && h('ul', {
          ref: menu, id: listId, class: 'select-dropdown', role: 'listbox',
          'aria-label': fieldAttrs['aria-label'] || props.placeholder || '选项',
          'data-placement': side.value,
          style: {
            maxHeight: maxHeight.value + 'px',
            top: side.value === 'up' ? 'auto' : 'calc(100% + 6px)',
            bottom: side.value === 'up' ? 'calc(100% + 6px)' : 'auto',
          },
        }, choices.map((option, index) => cloneVNode(option, {
          optionId: listId + '-' + index,
          active: activeId === listId + '-' + index,
          selected: option.props.value === props.modelValue,
          onMouseenter: () => { if (isEnabled(option)) setCursor(index) },
          onPick: () => commit(index),
        }))),
      ])
    }
  },
})
</script>

<style scoped>
.fun-select {
  position: relative;
  width: 100%;
  min-width: 0;
}

.select-trigger {
  position: relative;
}

.select-trigger input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: var(--control-min-block-size, 2.75rem);
  min-width: 0;
  padding-block: var(--control-padding-block, var(--spacing-sm, 8px));
  padding-inline: var(--control-padding-inline, var(--spacing-md, 12px)) 2.5rem;
  border: 1px solid var(--border-color-input, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
  text-overflow: ellipsis;
  cursor: pointer;
}

.select-trigger input::placeholder,
.select-chevron {
  color: var(--text-secondary);
}

.select-trigger input:focus-visible {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.select-trigger input:disabled {
  background: var(--bg-input-hover);
  color: var(--text-secondary);
  cursor: not-allowed;
}

.select-chevron {
  position: absolute;
  display: flex;
  inset-inline-end: var(--spacing-md, 12px);
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
}

.select-dropdown {
  position: absolute;
  inset-inline: 0;
  z-index: 10;
  box-sizing: border-box;
  margin: 0;
  padding: var(--spacing-xs, 4px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-popover, var(--bg-card));
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
  overflow-y: auto;
  overscroll-behavior: contain;
}
</style>
