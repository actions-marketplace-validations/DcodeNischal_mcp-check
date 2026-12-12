<template>
  <section aria-labelledby="history-title" class="mt-12">
    <h3 id="history-title" class="text-[11px] font-mono uppercase tracking-[0.25em] text-silver">Grade history</h3>
    <ol class="mt-4 space-y-4 border-l border-white/15 pl-5">
      <li v-for="e in events" :key="e.at" class="relative">
        <span class="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-silver ring-4 ring-black" aria-hidden="true"></span>
        <p class="flex flex-wrap items-center gap-2 text-sm text-white">
          <template v-if="e.type === 'grade_changed'">
            <span class="grid h-6 w-6 place-items-center rounded-md text-xs font-medium" :class="gradeStyle(e.previousGrade ?? '')">{{ e.previousGrade }}</span>
            <span class="text-silver" aria-hidden="true">→</span><span class="sr-only">to</span>
            <span class="grid h-6 w-6 place-items-center rounded-md text-xs font-medium" :class="gradeStyle(e.grade ?? '')">{{ e.grade }}</span>
            <span>{{ (e.previousGrade ?? 'F') > (e.grade ?? 'F') ? 'Improved' : 'Dropped' }}</span>
            <span class="text-silver">{{ e.previousScore }} to {{ e.score }} out of 100</span>
          </template>
          <template v-else-if="e.type === 'listed'">
            <span class="grid h-6 w-6 place-items-center rounded-md text-xs font-medium" :class="gradeStyle(e.grade ?? '')">{{ e.grade }}</span>
            <span>Listed in the directory</span>
            <span class="text-silver">{{ e.score }} out of 100</span>
          </template>
          <span v-else>Stopped answering checks</span>
        </p>
        <time :datetime="e.at" class="mt-1 block text-xs text-silver">{{ new Date(e.at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) }}</time>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import type { HistoryEvent } from '../api'
import { gradeStyle } from '../grades'

defineProps<{ events: HistoryEvent[] }>()
</script>
