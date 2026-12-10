import { onMounted, onScopeDispose, ref } from 'vue'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

export function useDossierDisguise() {
  const disguised = ref(isDisguiseModeEnabled())
  function sync() { disguised.value = isDisguiseModeEnabled() }
  onMounted(() => {
    window.addEventListener('disguise-mode-changed', sync)
    window.addEventListener('storage', sync)
  })
  onScopeDispose(() => {
    window.removeEventListener('disguise-mode-changed', sync)
    window.removeEventListener('storage', sync)
  })
  return disguised
}
