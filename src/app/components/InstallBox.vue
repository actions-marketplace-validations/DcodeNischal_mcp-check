<template>
  <section aria-labelledby="install-title" class="mt-4 rounded-2xl border border-white/10 bg-white/[0.02] p-5 md:p-6">
    <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
      <h3 id="install-title" class="text-sm text-white">Add to your client</h3>
      <div role="group" aria-label="Client" class="flex flex-wrap gap-1.5">
        <button v-for="s in setups" :key="s.id" type="button" :aria-pressed="chosen === s.id"
                class="rounded-full border px-3 py-1.5 text-xs transition cursor-pointer"
                :class="chosen === s.id ? 'border-white bg-white text-black' : 'border-white/15 text-silver hover:border-white/40 hover:text-white'"
                @click="choose(s.id)">{{ s.label }}</button>
      </div>
    </div>
    <p class="mt-4 text-xs text-silver">{{ setup.how }}</p>
    <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-start">
      <pre class="min-w-0 flex-1 overflow-x-auto rounded-lg border border-white/10 bg-black px-4 py-3 font-mono text-xs leading-relaxed text-white/90" tabindex="0" :aria-label="`${setup.label} setup`">{{ setup.code }}</pre>
      <div class="flex shrink-0 gap-2">
        <button type="button" class="min-w-20 rounded-lg border border-white/20 px-3 py-2.5 text-xs text-white transition hover:border-white/50 cursor-pointer" @click="copy(setup.code ?? '')">
          <span aria-live="polite">{{ copied ? 'Copied' : blocked ? 'Select to copy' : 'Copy' }}</span>
        </button>
        <a v-if="setup.link" :href="setup.link.href" class="rounded-lg bg-white px-3 py-2.5 text-xs font-medium text-black transition hover:bg-neutral-200">{{ setup.link.label }}</a>
      </div>
    </div>
    <p class="mt-3 text-xs leading-relaxed text-silver/80">
      <template v-if="signIn">Your client will open the server’s own sign-in page. </template>A grade covers how well the server works, not who runs it: only add servers you trust.
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Report } from '../api'
import { clientSetups } from '../clients'
import { useCopy } from '../copy'

const props = defineProps<{ report: Report }>()
const KEY = 'mcp-check:client'
const setups = computed(() => clientSetups({ url: props.report.url, name: props.report.serverInfo?.title || props.report.serverInfo?.name, era: props.report.era }))
// The client picked last time, so people who use one client don't pick it on every report.
const stored = (() => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
})()
const chosen = ref(setups.value.some((s) => s.id === stored) ? stored! : 'claude-code')
const setup = computed(() => setups.value.find((s) => s.id === chosen.value) ?? setups.value[0]!)
const signIn = computed(() => !!props.report.auth?.required)
const { copied, blocked, copy } = useCopy()

function choose(id: string) {
  chosen.value = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}
</script>
