import { ref } from 'vue'

/** Copy text, and remember for two seconds which item was copied (or that copying was blocked). */
export function useCopy() {
  const copied = ref('')
  const blocked = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined
  async function copy(text: string, key = 'copied') {
    clearTimeout(timer)
    copied.value = blocked.value = ''
    try {
      await navigator.clipboard.writeText(text)
      copied.value = key
    } catch {
      blocked.value = key
    }
    timer = setTimeout(() => (copied.value = blocked.value = ''), 2000)
  }
  return { copied, blocked, copy }
}
