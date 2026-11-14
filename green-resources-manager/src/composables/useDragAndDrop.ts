import { ref } from 'vue'

export interface DragDropOptions {
  onDrop?: (files: File[]) => Promise<void> | void
  acceptedExtensions?: string[]
  enabled?: boolean
}

export function useDragAndDrop({ onDrop, acceptedExtensions = [], enabled = true }: DragDropOptions = {}) {
  const isDragOver = ref(false)
  const extensions = acceptedExtensions.map(extension => extension.toLowerCase())

  function updateFileHover(event: DragEvent): boolean {
    // FileList is protected until drop. The drag type still identifies file drags.
    const transfer = event.dataTransfer
    const acceptsFiles = !!transfer && (
      transfer.types.includes('Files') || (transfer.files?.length ?? 0) > 0
    )
    isDragOver.value = acceptsFiles
    return acceptsFiles
  }

  function handleDragOver(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    const acceptsFiles = updateFileHover(event)
    if (event.dataTransfer) event.dataTransfer.dropEffect = acceptsFiles ? 'copy' : 'none'
  }

  function handleDragEnter(event: DragEvent) {
    if (!enabled) return
    event.preventDefault()
    updateFileHover(event)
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
