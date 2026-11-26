export interface ContextMenuItem {
  key: string
  icon: string
  label: string
  class?: string
  children?: ContextMenuItem[]
}

export interface ContextMenuHandler {
  [key: string]: (item: any) => unknown | Promise<unknown>
}

export function useResourceContextMenu(handlers: ContextMenuHandler) {
  async function handleContextMenuClick({ item, selectedItem }: {
    item: ContextMenuItem
    selectedItem: any
  }): Promise<void> {
    if (!selectedItem) return

    // Resource pages can register or replace actions after creating the menu.
    const key = item.key
    const action = Object.prototype.hasOwnProperty.call(handlers, key) ? handlers[key] : undefined
    if (typeof action !== 'function') {
      console.warn(`未找到菜单项 "${key}" 的处理函数`)
      return
    }

    await action(selectedItem)
  }

  return { handleContextMenuClick }
}
