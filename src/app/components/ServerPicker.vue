<template>
  <div>
    <label :for="inputId" class="block text-sm text-silver">{{ label }}</label>
    <input :id="inputId" v-model="q" type="search" autocomplete="off" spellcheck="false" placeholder="Search the directory"
           class="mt-2 w-full rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm placeholder:text-silver/60 focus:border-white/40 focus:outline-none" />
    <p class="mt-2 text-xs text-silver" aria-live="polite">
      <template v-if="state === 'loading'">Searching…</template>
      <template v-else-if="state === 'error'">The search didn't work. Please try again.</template>
      <template v-else-if="state === 'ready' && !found.length">No servers match.</template>
    </p>
    <ul v-if="found.length" class="mt-1 divide-y divide-white/5 rounded-xl border border-white/10">
      <li v-for="s in found" :key="s.id">
        <button type="button" class="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.04] cursor-pointer" @click="emit('pick', s.id)">
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sm font-medium" :class="gradeStyle(s.grade, { partial: !!s.partial })">{{ s.grade }}</span>
          <span class="min-w-0">
            <span class="block truncate text-sm text-white">{{ s.name || s.url }}</span>
            <span class="block truncate font-mono text-xs text-silver">{{ s.url }}</span>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, useId, watch } from 'vue'
import { listServers, type DirectoryEntry } from '../api'
import { gradeStyle } from '../grades'

const props = defineProps<{ label: string; exclude?: string }>()
const emit = defineEmits<{ pick: [id: string] }>()
const inputId = useId()
const q = ref('')
const found = ref<DirectoryEntry[]>([])
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')

let timer: ReturnType<typeof setTimeout> | undefined
let latest = 0
watch(q, (value) => {
  clearTimeout(timer)
  const ticket = ++latest
  const query = value.trim()
  if (query.length < 2) {
    found.value = []
    state.value = 'idle'
    return
  }
  timer = setTimeout(async () => {
    state.value = 'loading'
    try {
      const { servers } = await listServers({ q: query })
      if (ticket !== latest) return
      found.value = servers.filter((s) => s.id !== props.exclude).slice(0, 6)
      state.value = 'ready'
    } catch {
      if (ticket === latest) state.value = 'error'
    }
  }, 300)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>
