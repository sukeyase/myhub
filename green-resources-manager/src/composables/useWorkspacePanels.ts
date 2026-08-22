import { ref } from 'vue'

export interface WorkspacePanelOptions {
  leftOpen?: boolean
  rightOpen?: boolean
}

/**
 * Owns workspace panel state only. Persistence is deliberately left to callers.
 */
export function useWorkspacePanels(options: WorkspacePanelOptions = {}) {
  const leftOpen = ref(options.leftOpen ?? true)
  const rightOpen = ref(options.rightOpen ?? true)

  const setLeftOpen = (open: boolean) => {
    leftOpen.value = open
  }
  const setRightOpen = (open: boolean) => {
    rightOpen.value = open
  }
  const toggleLeft = () => {
    leftOpen.value = !leftOpen.value
  }
  const toggleRight = () => {
    rightOpen.value = !rightOpen.value
  }
  const closePanels = () => {
    leftOpen.value = false
    rightOpen.value = false
  }

  return {
    leftOpen,
    rightOpen,
    setLeftOpen,
    setRightOpen,
    toggleLeft,
    toggleRight,
    closePanels,
  }
}
