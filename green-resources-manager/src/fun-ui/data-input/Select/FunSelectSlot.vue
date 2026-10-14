<script>
import { defineComponent, ref, provide, toRef, h, cloneVNode, Fragment, getCurrentInstance, nextTick, onMounted, onBeforeUnmount } from 'vue'
import AppIcon from '../../../components/common/AppIcon.vue'

export default defineComponent({
  name: 'FunSelectSlot',
  inheritAttrs: false,
  props: ['modelValue', 'placeholder'],
  emits: ['update:modelValue', 'change'],
  setup(props, { slots, attrs, emit }) {
    const root = ref(null)
    const input = ref(null)
    const isOpen = ref(false)
    const activeIndex = ref(-1)
    const popupId = `fun-select-${getCurrentInstance().uid}-listbox`
    let options = []
    let search = ''
    let searchTimer
    const close = () => { isOpen.value = false; search = ''; clearTimeout(searchTimer) }
    const scrollActive = () => nextTick(() => {
      root.value?.querySelector('.is-active')?.scrollIntoView?.({ block: 'nearest' })
    })
    const open = (last = false) => {
      isOpen.value = true
      const selected = options.findIndex(option => option.props.value === props.modelValue)
      activeIndex.value = selected >= 0 ? selected : (options.length ? (last ? options.length - 1 : 0) : -1)
      scrollActive()
    }
    const select = (value) => {
      emit('update:modelValue', value)
      emit('change', value)
      close()
      input.value?.focus()
    }
    provide('selectContext', { modelValue: toRef(props, 'modelValue'), changeValue: select })
    const onKeydown = (event) => {
      const { key } = event
      if (key === 'Escape') {
        if (isOpen.value) { event.preventDefault(); event.stopPropagation(); close() }
        return
      }
      if (key === 'Tab') { close(); return }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) {
        event.preventDefault()
        if (!isOpen.value) {
          open(key === 'ArrowUp' || key === 'End')
          if (key === 'Home') activeIndex.value = options.length ? 0 : -1
          if (key === 'End') activeIndex.value = options.length - 1
          return
        }
        if (key === 'Enter' || key === ' ') {
          if (options[activeIndex.value]) select(options[activeIndex.value].props.value)
          return
        }
        if (key === 'Home') activeIndex.value = options.length ? 0 : -1
        else if (key === 'End') activeIndex.value = options.length - 1
        else if (options.length) activeIndex.value = (activeIndex.value + (key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        scrollActive()
      } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        if (!isOpen.value) open()
        search += key.toLocaleLowerCase()
        clearTimeout(searchTimer)
        searchTimer = setTimeout(() => { search = '' }, 600)
        const match = options.findIndex(option => String(option.props.label ?? '').toLocaleLowerCase().startsWith(search))
        if (match >= 0) { activeIndex.value = match; scrollActive() }
      }
    }
    const outside = (event) => { if (!root.value?.contains(event.target)) close() }
    onMounted(() => document.addEventListener('click', outside))
    onBeforeUnmount(() => { document.removeEventListener('click', outside); clearTimeout(searchTimer) })
    const flatten = (nodes) => nodes.flatMap(node => node.type === Fragment ? flatten(node.children || []) : node.props && 'value' in node.props ? [node] : [])
    return () => {
      // Resolve during render: slot-only label/option changes must update even when modelValue is unchanged.
      options = flatten(slots.default?.() || [])
      const selected = options.find(option => option.props.value === props.modelValue)
      const label = selected ? selected.props.label : (typeof props.modelValue === 'string' || typeof props.modelValue === 'number' ? String(props.modelValue) : '')
      const active = options[activeIndex.value] ? `${popupId}-${activeIndex.value}` : undefined
      const { class: className, style, ...inputAttrs } = attrs
      return h('div', {
        ref: root, class: ['fun-select', className], style,
        onFocusout: event => { if (!root.value?.contains(event.relatedTarget)) close() },
      }, [
        h('div', { class: 'select-trigger', onClick: () => { input.value?.focus(); isOpen.value ? close() : open() } }, [
          h('input', { ...inputAttrs, ref: input, readonly: true, value: label, placeholder: props.placeholder,
            role: 'combobox', 'aria-autocomplete': 'none', 'aria-haspopup': 'listbox',
            'aria-expanded': String(isOpen.value), 'aria-controls': popupId,
            'aria-activedescendant': isOpen.value ? active : undefined, onKeydown }),
          h('span', { class: 'select-chevron', 'aria-hidden': 'true' }, [h(AppIcon, { name: 'chevron-down', decorative: true, size: 16 })]),
        ]),
        isOpen.value ? h('ul', { id: popupId, class: 'select-dropdown', role: 'listbox', 'aria-label': attrs['aria-label'] || props.placeholder || '选项' },
          options.map((option, index) => cloneVNode(option, { optionId: `${popupId}-${index}`, active: index === activeIndex.value,
            onMouseenter: () => { activeIndex.value = index } }))) : null,
      ])
    }
  },
})
</script>

<style scoped>
.fun-select { position: relative; width: 100%; max-width: 100%; min-width: 0; }
.select-trigger { position: relative; }
.select-trigger input { display: block; width: 100%; min-width: 0; min-height: 44px; box-sizing: border-box; padding: 10px 40px 10px 12px; border: 1px solid var(--border-color); border-radius: var(--radius-md, 6px); background: var(--bg-secondary); color: var(--text-primary); font: inherit; cursor: pointer; text-overflow: ellipsis; }
.select-trigger input::placeholder { color: var(--text-secondary); }
.select-trigger input:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; border-color: var(--color-primary); }
.select-chevron { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); display: flex; color: var(--text-secondary); pointer-events: none; }
.select-dropdown { position: absolute; top: calc(100% + 6px); left: 0; width: 100%; box-sizing: border-box; border: 1px solid var(--border-color); border-radius: var(--radius-md, 6px); background: var(--bg-popover, var(--bg-card)); color: var(--text-primary); box-shadow: var(--shadow-md); z-index: 10; max-height: 240px; overflow-y: auto; overscroll-behavior: contain; padding: 4px; margin: 0; }
</style>
