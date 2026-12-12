<template>
  <div>
    <section aria-labelledby="compare-title" class="max-w-3xl">
      <p class="font-mono text-[11px] uppercase tracking-[0.3em] text-emerald-300">Compare</p>
      <h1 id="compare-title" class="mt-4 text-4xl font-light tracking-tight md:text-5xl">Two servers, side by side.</h1>
    </section>

    <div class="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div v-for="slot in SLOTS" :key="slot" class="min-w-0">
        <div v-if="sides[slot].report" class="flex h-full items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.02] p-5">
          <span class="grid h-14 w-14 shrink-0 place-items-center rounded-xl text-3xl font-medium" :class="gradeStyle(sides[slot].report!.grade, { partial: !!sides[slot].report!.partial, ring: true })" :aria-label="`Grade ${sides[slot].report!.grade}`" role="img">{{ sides[slot].report!.grade }}</span>
          <div class="min-w-0 flex-1">
            <h2 class="break-words text-lg font-light"><RouterLink :to="`/r/${sides[slot].id}`" class="underline decoration-white/30 underline-offset-4 hover:decoration-white">{{ nameOf(sides[slot].report!) }}</RouterLink></h2>
            <p class="mt-1 break-all font-mono text-xs text-silver">{{ sides[slot].report!.url }}</p>
            <button type="button" class="mt-3 text-xs text-silver underline decoration-white/30 underline-offset-4 hover:text-white cursor-pointer" @click="pick(slot, undefined)">Change</button>
          </div>
        </div>
        <p v-else-if="sides[slot].state === 'loading'" class="text-sm text-silver" role="status">Loading…</p>
        <template v-else>
          <p v-if="sides[slot].state === 'missing'" role="alert" class="mb-3 text-sm text-rose-300">That report couldn't be loaded. Pick another server.</p>
          <ServerPicker :label="slot === 'a' ? 'First server' : 'Second server'" :exclude="sides[slot === 'a' ? 'b' : 'a'].id" @pick="(id) => pick(slot, id)" />
        </template>
      </div>
    </div>

    <template v-if="a && b">
      <p v-if="a.partial || b.partial" class="mt-4 text-xs text-silver">A grey grade is for a server that needs sign-in: only whether it answers and how it handles sign-in were graded.</p>
      <table class="mt-12 w-full table-fixed text-sm">
        <caption class="sr-only">{{ nameOf(a) }} and {{ nameOf(b) }} compared</caption>
        <colgroup><col class="w-[34%] sm:w-2/5" /><col /><col /></colgroup>
        <thead>
          <tr class="border-b border-white/15 text-left text-xs text-silver">
            <td class="py-3"></td>
            <th scope="col" class="truncate py-3 pr-3 font-normal">{{ nameOf(a) }}</th>
            <th scope="col" class="truncate py-3 font-normal">{{ nameOf(b) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in facts" :key="r.label" class="border-b border-white/5 align-top">
            <th scope="row" class="py-3 pr-3 text-left font-normal text-silver">{{ r.label }}</th>
            <td class="break-words py-3 pr-3 text-white">{{ r.a }}</td>
            <td class="break-words py-3 text-white">{{ r.b }}</td>
          </tr>
        </tbody>
      </table>

      <div class="mt-14 flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-xl font-light">Checks</h2>
        <label class="flex cursor-pointer items-center gap-2 text-xs text-silver"><input v-model="onlyDifferent" type="checkbox" class="accent-emerald-400" /> Only where they differ</label>
      </div>
      <p v-if="!checks.length" class="mt-4 text-sm text-silver">They got the same result on every check.</p>
      <table v-else class="mt-4 w-full table-fixed text-sm">
        <caption class="sr-only">Check results</caption>
        <colgroup><col class="w-[34%] sm:w-2/5" /><col /><col /></colgroup>
        <thead class="sr-only"><tr><th scope="col">Check</th><th scope="col">{{ nameOf(a) }}</th><th scope="col">{{ nameOf(b) }}</th></tr></thead>
        <tbody>
          <tr v-for="c in checks" :key="c.id" class="border-b border-white/5 align-top first:border-t">
            <th scope="row" class="py-3 pr-3 text-left font-normal text-silver">{{ c.title }}</th>
            <td v-for="(side, i) in [c.a, c.b]" :key="i" class="py-3" :class="i === 0 && 'pr-3'">
              <span class="flex items-start gap-2" :title="side?.detail">
                <span class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold" :class="RESULT[side?.status ?? 'none'].style" aria-hidden="true">{{ RESULT[side?.status ?? 'none'].icon }}</span>
                <span class="text-white">{{ RESULT[side?.status ?? 'none'].label }}</span>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getReport, type Report } from '../api'
import ServerPicker from '../components/ServerPicker.vue'
import { gradeStyle } from '../grades'

type Slot = 'a' | 'b'
const SLOTS: Slot[] = ['a', 'b']
const ID = /^[a-z2-9]{12}$/

const route = useRoute()
const router = useRouter()
const sides = reactive<Record<Slot, { id?: string; report?: Report; state: 'empty' | 'loading' | 'ready' | 'missing' }>>({ a: { state: 'empty' }, b: { state: 'empty' } })

// The address says which servers are compared, so a comparison can be shared, and Back undoes a pick.
const pick = (slot: Slot, id: string | undefined) => router.push({ query: { ...route.query, [slot]: id } })
async function show(slot: Slot, id: string | undefined) {
  if (sides[slot].id === id) return
  sides[slot] = { id, state: id ? 'loading' : 'empty' }
  if (!id) return
  const found = ID.test(id) ? await getReport(id).catch(() => null) : null
  if (sides[slot].id !== id) return
  sides[slot] = found ? { id, report: found.report, state: 'ready' } : { id, state: 'missing' }
}
for (const slot of SLOTS) {
  watch(() => (typeof route.query[slot] === 'string' ? route.query[slot] : undefined), (id) => void show(slot, id), { immediate: true })
}

const a = computed(() => sides.a.report)
const b = computed(() => sides.b.report)
const nameOf = (r: Report) => r.serverInfo?.title || r.serverInfo?.name || new URL(r.url).hostname

const TRANSPORT: Record<string, string> = { modern: 'Streamable HTTP', 'legacy-streamable': 'Streamable HTTP (sessions)', 'legacy-sse': 'HTTP+SSE (deprecated)' }
const hint = (r: Report, name: string, value: boolean) => r.tools.filter((t) => t.annotations?.[name] === value).length
const kb = (r: Report) => Math.round(new TextEncoder().encode(JSON.stringify(r.tools)).length / 1024)
const known = (r: Report, value: string) => (r.partial || !r.connected ? 'Unknown until signed in' : value)
const FACTS: [label: string, value: (r: Report) => string][] = [
  ['Score', (r) => `${r.score} out of 100`],
  ['Sign-in', (r) => (r.auth?.required ? 'Required' : 'Not needed')],
  ['Spec version', (r) => r.version ?? 'Unknown'],
  ['Transport', (r) => (r.era ? TRANSPORT[r.era] : undefined) ?? 'Unknown'],
  ['Tools', (r) => known(r, String(r.tools.length))],
  ['Tools marked read-only', (r) => known(r, String(hint(r, 'readOnlyHint', true)))],
  ['Tools marked destructive', (r) => known(r, String(hint(r, 'destructiveHint', true)))],
  ['Size of the tool list', (r) => known(r, `About ${Math.max(1, kb(r))} KB`)],
  ['Prompts and resources', (r) => known(r, String(r.prompts.length + r.resources.length + r.resourceTemplates.length))],
  ['Last checked', (r) => new Date(r.checkedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
]
const facts = computed(() => (a.value && b.value ? FACTS.map(([label, value]) => ({ label, a: value(a.value!), b: value(b.value!) })) : []))

const RESULT = {
  pass: { icon: '✓', label: 'Passed', style: 'bg-emerald-400/15 text-emerald-300' },
  warn: { icon: '!', label: 'Warning', style: 'bg-amber-400/15 text-amber-300' },
  fail: { icon: '✕', label: 'Failed', style: 'bg-rose-400/15 text-rose-300' },
  info: { icon: 'i', label: 'Note', style: 'bg-white/10 text-silver' },
  skip: { icon: '–', label: 'Not tested', style: 'bg-white/5 text-silver' },
  none: { icon: '–', label: 'Not checked', style: 'bg-white/5 text-silver' },
} as const
const onlyDifferent = ref(true)
const checks = computed(() => {
  if (!a.value || !b.value) return []
  const titles = new Map([...a.value.checks, ...b.value.checks].map((c) => [c.id, c.title]))
  const of = (r: Report, id: string) => r.checks.find((c) => c.id === id)
  return [...titles]
    .map(([id, title]) => ({ id, title, a: of(a.value!, id), b: of(b.value!, id) }))
    .filter((c) => !onlyDifferent.value || c.a?.status !== c.b?.status)
})
</script>
