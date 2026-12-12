<template>
  <div>
    <section aria-labelledby="trends-title" class="max-w-3xl">
      <p class="font-mono text-[11px] uppercase tracking-[0.3em] text-emerald-300">Trends</p>
      <h1 id="trends-title" class="mt-4 text-4xl font-light tracking-tight md:text-5xl">How public MCP servers are doing.</h1>
      <p class="mt-4 text-base leading-relaxed text-silver">
        Counted from every server in the <RouterLink to="/servers" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">directory</RouterLink>,
        one point a day. Grades and problems cover the servers that can be graded without signing in.
      </p>
    </section>

    <p v-if="state === 'loading'" class="mt-12 text-sm text-silver" role="status">Loading…</p>
    <p v-else-if="state === 'error'" role="alert" class="mt-12 text-sm text-rose-300">These numbers couldn't be loaded. Please try again.</p>

    <template v-else>
      <p v-if="days.length < 7" class="mt-10 max-w-3xl rounded-xl border border-white/10 bg-white/[0.02] px-5 py-4 text-sm text-silver">
        Daily records began on {{ longDay(days[0]!.day) }}, so it's early for trends. The lines fill in as each day is added.
      </p>
      <div class="mt-8 grid gap-4 md:grid-cols-2">
        <TrendChart v-for="c in charts" :key="c.title" v-bind="c" />
      </div>

      <div v-if="stats" class="mt-16 grid gap-x-16 gap-y-14 md:grid-cols-2">
        <section aria-labelledby="problems-title">
          <h2 id="problems-title" class="text-xl font-light text-white">Most common problems</h2>
          <BarList class="mt-6" :rows="stats.issues.map((i) => ({ label: problemName(i), value: i.servers }))" :whole="stats.issuesBase" />
        </section>
        <div class="space-y-14">
          <section aria-labelledby="versions-title">
            <h2 id="versions-title" class="text-xl font-light text-white">Spec versions</h2>
            <BarList class="mt-6" :rows="stats.versions.map((v) => ({ label: v.version, value: v.servers }))" :whole="spoken(stats)" />
          </section>
          <!-- Shown once nearly every server's tools are known (see originOpen in src/worker/stats.ts). -->
          <section v-if="open" aria-labelledby="open-title">
            <h2 id="open-title" class="text-xl font-light text-white">What servers open to any website can do</h2>
            <p class="mt-2 text-sm leading-relaxed text-silver">{{ open.total.toLocaleString() }} servers accept requests sent by any web page. This is what their tools say they do.</p>
            <BarList class="mt-6" :rows="open.rows" :whole="open.known" />
          </section>
        </div>
      </div>

      <details class="group mt-16">
        <summary class="cursor-pointer list-none text-sm text-silver transition hover:text-white"><span class="inline-block transition group-open:rotate-90" aria-hidden="true">›</span> Every day as a table</summary>
        <div class="mt-4 overflow-x-auto rounded-xl border border-white/10" tabindex="0" role="region" aria-label="Every day as a table">
          <table class="w-full text-right text-sm tabular-nums">
            <thead class="text-xs text-silver">
              <tr class="border-b border-white/10">
                <th scope="col" class="px-4 py-3 text-left font-normal">Day</th>
                <th v-for="c in charts" :key="c.title" scope="col" class="px-4 py-3 font-normal">{{ c.title }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(d, i) in days" :key="d.day" class="border-b border-white/5 last:border-0">
                <th scope="row" class="whitespace-nowrap px-4 py-2.5 text-left font-normal text-white">{{ d.day }}</th>
                <td v-for="c in charts" :key="c.title" class="px-4 py-2.5 text-white">{{ c.unit ? `${(Math.round(c.points[i]!.value * 10) / 10).toFixed(1)}%` : c.points[i]!.value.toLocaleString() }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
      <p class="mt-6 text-xs text-silver/80">
        The same numbers as JSON: <a href="/api/stats" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">/api/stats</a> and
        <a href="/api/stats/history" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">/api/stats/history</a>.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getStats, getStatsHistory, type DirectoryStats, type StatsDay } from '../api'
import BarList from '../components/BarList.vue'
import TrendChart from '../components/TrendChart.vue'
import { problemName } from '../grades'
import { MODERN_VERSION } from '../../mcp/types'

const state = ref<'loading' | 'ready' | 'error'>('loading')
const days = ref<StatsDay[]>([])
const stats = ref<DirectoryStats>()

onMounted(async () => {
  try {
    const [history, now] = await Promise.all([getStatsHistory(), getStats()])
    days.value = history
    stats.value = now
    state.value = history.length ? 'ready' : 'error'
  } catch {
    state.value = 'error'
  }
})

/** Servers whose spec version is known. */
const spoken = (s: Pick<StatsDay, 'versions'>) => s.versions.reduce((n, v) => n + v.servers, 0)
const share = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0)

const charts = computed(() => {
  const series = (value: (d: StatsDay) => number) => days.value.map((d) => ({ day: d.day, value: value(d) }))
  return [
    { title: 'Servers in the directory', points: series((d) => d.listed) },
    { title: 'Graded A or B', unit: 'percent' as const, points: series((d) => share(d.grades.A + d.grades.B, d.graded)) },
    { title: 'On the current spec', note: MODERN_VERSION, unit: 'percent' as const, points: series((d) => share(d.versions.find((v) => v.version === MODERN_VERSION)?.servers ?? 0, spoken(d))) },
    { title: 'Accept requests from any website', note: 'The spec says to refuse them', unit: 'percent' as const, points: series((d) => share(d.issues.find((i) => i.id === 'security.origin')?.servers ?? 0, d.graded)) },
  ]
})

const open = computed(() => {
  const o = stats.value?.originOpen
  if (!o?.total || o.unknown > o.total * 0.05) return undefined
  return {
    total: o.total,
    known: o.total - o.unknown,
    rows: [
      { label: 'Can change things', value: o.canWrite },
      { label: 'Don’t say', value: o.unannotated },
      { label: 'Only read', value: o.readOnly },
    ],
  }
})

const longDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
</script>
