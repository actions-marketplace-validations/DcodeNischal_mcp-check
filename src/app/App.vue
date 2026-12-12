<template>
  <div class="min-h-screen flex flex-col">
    <a href="#main" class="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-black">Skip to content</a>

    <header class="relative z-40 border-b border-white/10" @keydown.esc="close">
      <div class="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <RouterLink to="/" class="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono text-sm tracking-tight">
          <span class="grid h-6 w-6 place-items-center rounded-md bg-white text-[11px] font-bold text-black" aria-hidden="true">✓</span>
          MCP Check
        </RouterLink>
        <nav aria-label="Main" class="hidden items-center gap-5 text-sm text-silver md:flex">
          <RouterLink v-for="l in LINKS" :key="l.to" :to="l.to" class="hover:text-white" active-class="" exact-active-class="text-white">{{ l.label }}</RouterLink>
          <a :href="REPO" target="_blank" rel="noopener" class="hover:text-white">GitHub</a>
        </nav>
        <!-- Phones: 44px to tap, with negative margins so the header stays the same height. -->
        <button ref="toggle" type="button" class="-my-3 -mr-3 grid h-11 w-11 place-items-center text-white md:hidden cursor-pointer"
                :aria-expanded="open" aria-controls="mobile-menu" :aria-label="open ? 'Close menu' : 'Open menu'" @click="open = !open">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
            <path v-if="open" d="M6 6l12 12M18 6L6 18" />
            <path v-else d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </div>
      <nav v-show="open" id="mobile-menu" aria-label="Main" class="absolute inset-x-0 top-full border-y border-white/10 bg-black px-5 py-2 md:hidden">
        <RouterLink v-for="l in LINKS" :key="l.to" :to="l.to" class="block border-b border-white/5 py-3.5 text-base text-silver" active-class="" exact-active-class="text-white" @click="open = false">{{ l.label }}</RouterLink>
        <a :href="REPO" target="_blank" rel="noopener" class="block py-3.5 text-base text-silver" @click="open = false">GitHub</a>
      </nav>
      <!-- Tapping anywhere else closes the menu. -->
      <div v-if="open" class="absolute inset-x-0 top-full -z-10 h-screen bg-black/60 md:hidden" aria-hidden="true" @click="open = false"></div>
    </header>

    <main id="main" class="mx-auto w-full max-w-5xl flex-1 px-5 pb-24 pt-14 md:pt-20" tabindex="-1">
      <RouterView />
    </main>

    <footer class="border-t border-white/10">
      <div class="mx-auto flex max-w-5xl flex-col gap-4 px-5 py-8 text-sm text-silver md:flex-row md:items-center md:justify-between">
        <p>
          Built by <a href="https://nischaldhakal.com.np" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">Nischal Dhakal</a>.
          Open source on <a href="https://github.com/DcodeNischal/mcp-check" target="_blank" rel="noopener" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">GitHub</a>.
        </p>
        <p>
          Want to charge for your MCP tools?
          <a :href="nexus402" target="_blank" rel="noopener" class="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:decoration-emerald-300">Nexus402 →</a>
        </p>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'

const nexus402 = 'https://app.nexus402.dev/?utm_source=mcp-check&utm_medium=referral&utm_campaign=nexus402_launch&utm_content=footer'

const REPO = 'https://github.com/DcodeNischal/mcp-check'
const LINKS = [
  { to: '/', label: 'Check' },
  { to: '/servers', label: 'Directory' },
  { to: '/trends', label: 'Trends' },
  { to: '/compare', label: 'Compare' },
  { to: '/methodology', label: 'How it grades' },
]

const open = ref(false)
const toggle = ref<HTMLButtonElement>()
const route = useRoute()
watch(() => route.path, () => (open.value = false))

function close() {
  if (!open.value) return
  open.value = false
  toggle.value?.focus()
}
</script>
