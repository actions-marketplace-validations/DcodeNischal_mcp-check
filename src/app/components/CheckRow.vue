<template>
  <li class="flex gap-4 px-5 py-4">
    <span class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold" :class="STYLE[check.status]" role="img" :aria-label="LABEL[check.status]">{{ ICON[check.status] }}</span>
    <div class="min-w-0 flex-1">
      <p class="flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-white">{{ (category && PROBLEMS[check.id]) || check.title }}<span v-if="category" class="hidden text-xs text-silver sm:inline">{{ category }}</span></p>
      <p class="mt-1 text-sm leading-relaxed text-silver break-words">{{ check.detail }}</p>
      <p v-if="check.fix" class="mt-2 text-sm leading-relaxed text-white/80"><span class="font-mono text-[11px] uppercase tracking-widest text-emerald-300">Fix</span> {{ check.fix }}</p>
    </div>
  </li>
</template>

<script setup lang="ts">
import type { Report } from '../api'
import { PROBLEMS } from '../grades'

// `category` is given in the list of problems, where rows come from every category.
defineProps<{ check: Report['checks'][number]; category?: string }>()

const ICON = { pass: '✓', warn: '!', fail: '✕', info: 'i', skip: '–' } as const
const LABEL = { pass: 'Passed', warn: 'Warning', fail: 'Failed', info: 'Note', skip: 'Not tested' } as const
const STYLE = {
  pass: 'bg-emerald-400/15 text-emerald-300',
  warn: 'bg-amber-400/15 text-amber-300',
  fail: 'bg-rose-400/15 text-rose-300',
  info: 'bg-white/10 text-silver',
  skip: 'bg-white/5 text-silver/70',
} as const
</script>
