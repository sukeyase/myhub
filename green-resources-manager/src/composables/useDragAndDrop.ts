import { ref } from 'vue'

export interface DragDropOptions {
  onDrop?: (files: File[]) => Promise<void> | void
  acceptedExtensions?: string[]
  enabled?: boolean
}

export function useDragAndDrop({ onDrop, acceptedExtensions = [], enabled = true }: DragDropOptions = {}) {
  const isDragOver = ref(false)
  const extensions = acceptedExtensions.map(extension => extension.toLowerCase())

  function handleDragOver(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }

  function handleDragEnter(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    isDragOver.value = true
  }

  function handleDragLeave(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    const next = event.relatedTarget
    const area = event.currentTarget
    if (area instanceof Node && next instanceof Node && area.contains(next)) return
    isDragOver.value = false
  }

  async function handleDrop(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    isDragOver.value = false
    if (!onDrop) return

    const files = Array.from(event.dataTransfer?.files ?? [])
    const accepted = extensions.length
      ? files.filter(file => extensions.some(extension => file.name.toLowerCase().endsWith(extension)))
      : files
    if (accepted.length) await onDrop(accepted)
  }

  return { isDragOver, handleDragOver, handleDragEnter, handleDragLeave, handleDrop }
}
