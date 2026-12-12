<template>
  <figure class="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
    <figcaption class="flex items-start justify-between gap-4">
      <span>
        <span class="block text-sm text-white">{{ title }}</span>
        <span v-if="note" class="mt-0.5 block text-xs text-silver">{{ note }}</span>
      </span>
      <span class="text-right">
        <span class="block text-2xl font-light text-white">{{ format(current.value) }}</span>
        <span class="block text-xs text-silver">{{ dayLabel(current.day) }}</span>
      </span>
    </figcaption>
    <div ref="box" class="mt-4">
      <svg v-if="width" :width="width" :height="HEIGHT" role="img" :aria-label="summary" tabindex="0" class="block touch-pan-y overflow-visible rounded"
           @pointermove="onMove" @pointerleave="at = undefined" @blur="at = undefined" @keydown="onKey">
        <g v-for="t in ticks" :key="t">
          <line :x1="LEFT" :x2="width" :y1="y(t)" :y2="y(t)" stroke="rgb(255 255 255 / 0.1)" />
          <text :x="LEFT - 8" :y="y(t) + 4" text-anchor="end" class="fill-silver text-[11px] tabular-nums">{{ format(t) }}</text>
        </g>
        <line v-if="at !== undefined" :x1="x(at)" :x2="x(at)" :y1="TOP" :y2="HEIGHT - BOTTOM" stroke="rgb(255 255 255 / 0.4)" />
        <path v-if="points.length > 1" :d="line" fill="none" stroke="#34d399" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <circle :cx="x(shown)" :cy="y(points[shown]!.value)" r="4" fill="#34d399" stroke="#000" stroke-width="2" />
        <text :x="LEFT" :y="HEIGHT - 4" class="fill-silver text-[11px]">{{ dayLabel(points[0]!.day) }}</text>
        <text v-if="points.length > 1" :x="width" :y="HEIGHT - 4" text-anchor="end" class="fill-silver text-[11px]">{{ dayLabel(points.at(-1)!.day) }}</text>
      </svg>
    </div>
  </figure>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ title: string; note?: string; unit?: 'percent'; points: { day: string; value: number }[] }>()

const HEIGHT = 168
const TOP = 10
const BOTTOM = 24
const LEFT = 48

// Drawn at the box's real width, so text keeps its size on every screen.
const box = ref<HTMLElement>()
const width = ref(0)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([e]) => (width.value = Math.floor(e!.contentRect.width)))
  observer.observe(box.value!)
})
onBeforeUnmount(() => observer?.disconnect())

const format = (v: number) => (props.unit === 'percent' ? `${Math.round(v * 10) / 10}%` : v.toLocaleString())
const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** Round steps (1, 2 or 5 times a power of ten) around the data, so small changes are visible. */
const ticks = computed(() => {
  const values = props.points.map((p) => p.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = Math.max(high - low, props.unit === 'percent' ? 4 : high * 0.04, 1)
  const rough = span / 2
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!
  const first = Math.max(0, Math.floor(low / step) * step)
  const out = [first]
  while (out.at(-1)! < high || out.length < 3) out.push(out.at(-1)! + step)
  return props.unit === 'percent' ? out.filter((t) => t <= 100 || t - step < high) : out
})

const times = computed(() => props.points.map((p) => Date.parse(p.day)))
// By date, not by position: a missing day leaves a gap of the right size.
const x = (i: number) => {
  const first = times.value[0]!
  const last = times.value.at(-1)!
  return last === first ? (LEFT + width.value) / 2 : LEFT + 4 + ((times.value[i]! - first) / (last - first)) * (width.value - LEFT - 8)
}
const y = (v: number) => {
  const low = ticks.value[0]!
  const high = ticks.value.at(-1)!
  return HEIGHT - BOTTOM - ((v - low) / (high - low)) * (HEIGHT - BOTTOM - TOP)
}
const line = computed(() => props.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(''))

// The figure beside the title follows the pointer (or the arrow keys), and rests on the latest day.
const at = ref<number>()
const shown = computed(() => Math.min(at.value ?? props.points.length - 1, props.points.length - 1))
const current = computed(() => props.points[shown.value]!)
function onMove(e: PointerEvent) {
  const left = (e.currentTarget as SVGElement).getBoundingClientRect().left
  const px = e.clientX - left
  let best = 0
  for (let i = 1; i < props.points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i
  at.value = best
}
function onKey(e: KeyboardEvent) {
  const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
  if (!move) return
  e.preventDefault()
  at.value = Math.min(props.points.length - 1, Math.max(0, shown.value + move))
}

const summary = computed(() => {
  const first = props.points[0]!
  const last = props.points.at(-1)!
  return props.points.length > 1 ? `${props.title}: ${format(first.value)} on ${dayLabel(first.day)}, ${format(last.value)} on ${dayLabel(last.day)}. Use the arrow keys to read each day.` : `${props.title}: ${format(last.value)} on ${dayLabel(last.day)}.`
})
</script>
