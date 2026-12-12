<template>
  <!-- One measure, so one colour: the label names each row and the number is printed beside it. -->
  <ul class="space-y-3">
    <li v-for="r in rows" :key="r.label" class="group" :title="`${r.label}: ${r.value.toLocaleString()} of ${whole.toLocaleString()}`">
      <div class="flex items-baseline justify-between gap-4 text-sm">
        <RouterLink v-if="r.to" :to="r.to" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">{{ r.label }}</RouterLink>
        <span v-else class="text-white">{{ r.label }}</span>
        <span class="shrink-0 tabular-nums text-silver"><span class="text-white">{{ percent(r.value, whole) }}</span><span class="sr-only">, </span><span class="ml-2 inline-block min-w-12 text-right text-xs">{{ r.value.toLocaleString() }}</span></span>
      </div>
      <div class="mt-1.5 h-2 bg-white/[0.06]" aria-hidden="true">
        <div class="h-full rounded-r bg-emerald-400 transition-colors group-hover:bg-emerald-300" :style="{ width: `${whole ? Math.max(r.value ? 0.3 : 0, (r.value / whole) * 100) : 0}%` }"></div>
      </div>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { percent } from '../grades'

defineProps<{ rows: { label: string; value: number; to?: RouteLocationRaw }[]; whole: number }>()
</script>
