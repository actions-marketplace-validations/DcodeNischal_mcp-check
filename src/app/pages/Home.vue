<template>
  <div>
    <section aria-labelledby="hero-title" class="max-w-3xl">
      <p class="font-mono text-[11px] uppercase tracking-[0.3em] text-emerald-300">Free · No sign-up</p>
      <h1 id="hero-title" class="mt-4 text-4xl font-light tracking-tight md:text-6xl">Grade any MCP server.</h1>
      <p class="mt-5 max-w-2xl text-base leading-relaxed text-silver md:text-lg">
        Paste a server URL. MCP Check tests it against the current spec, grades its tools, auth, security and speed,
        and tells you exactly how to fix what it finds. Then try its tools right here.
      </p>
    </section>

    <div class="mt-10 max-w-3xl">
      <CheckForm ref="form" :busy="busy" :error="error" @submit="onSubmit" @signin="onSignIn" />
      <p v-if="!result && !busy" class="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-silver">
        See a report:
        <RouterLink v-for="e in EXAMPLES" :key="e.id" :to="`/r/${e.id}`" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">{{ e.name }}</RouterLink>
      </p>
      <p v-if="!result && !busy" class="mt-5 text-xs leading-relaxed text-silver">
        Also in your agent: add <code class="font-mono text-white/80">https://mcp.nischaldhakal.com.np/mcp</code> as an MCP server.
        In your terminal: <code class="font-mono text-white/80">npx @dcodenischal/mcp-check &lt;url&gt;</code>. And in CI as a
        <a href="https://github.com/DcodeNischal/mcp-check#github-action" target="_blank" rel="noopener" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">GitHub Action</a>.
      </p>
    </div>

    <!-- Where public servers stand. Left out if the numbers can't be loaded: the checker works without them. -->
    <section v-if="!result && !busy && stats" class="mt-20 border-t border-white/10 pt-12" aria-labelledby="standing-title">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <h2 id="standing-title" class="max-w-xl text-balance text-2xl font-light leading-snug tracking-tight md:text-3xl">{{ stats.listed.toLocaleString() }} public servers checked so far.</h2>
        <p class="flex gap-5 text-sm">
          <RouterLink to="/servers" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">Browse them</RouterLink>
          <RouterLink to="/trends" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">See trends</RouterLink>
        </p>
      </div>
      <div class="mt-10 grid gap-x-16 gap-y-12 md:grid-cols-2">
        <div>
          <h3 class="text-sm text-silver">Grades</h3>
          <BarList class="mt-5" :rows="gradeRows" :whole="stats.graded" />
        </div>
        <div>
          <h3 class="text-sm text-silver">Most common problems</h3>
          <BarList class="mt-5" :rows="problemRows" :whole="stats.issuesBase" />
        </div>
      </div>
      <p class="mt-8 text-xs text-silver/80">Out of the {{ stats.graded.toLocaleString() }} servers that can be graded without signing in.</p>
    </section>

    <div v-if="busy" class="mt-12 flex items-center gap-3 text-sm text-silver" role="status" aria-live="polite">
      <span class="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true"></span>
      Connecting, detecting the spec version, and running the checks…
    </div>

    <div v-if="result && !busy && needsSignIn" class="mt-12 flex flex-col gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/[0.05] p-5 sm:flex-row sm:items-center sm:justify-between">
      <p class="text-sm leading-relaxed text-silver">
        <span class="text-white">This server needs sign-in.</span>
        <template v-if="canSignIn"> Sign in to grade its tools and try them here. Your token stays in this tab.</template>
        <template v-else> Its sign-in only works with apps registered by hand, so paste a token under “Sign in, token or custom headers” to grade its tools.</template>
      </p>
      <button v-if="canSignIn" type="button" class="shrink-0 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-neutral-200 cursor-pointer" @click="form?.signIn()">Sign in with OAuth</button>
    </div>

    <ReportView v-if="result && !busy" :report="result.report" :log="result.log" :target="target!">
      <template v-if="result.receipt" #actions>
        <ShareBox :key="result.report.checkedAt" :report="result.report" :receipt="result.receipt" />
        <InstallBox v-if="result.report.connected || result.report.auth" :report="result.report" />
      </template>
    </ReportView>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ApiError, checkServer, claimSignIn, getStats, startSignIn, type DirectoryStats, type Exchange, type Receipt, type Report, type Target } from '../api'
import BarList from '../components/BarList.vue'
import { problemName } from '../grades'
import CheckForm from '../components/CheckForm.vue'
import InstallBox from '../components/InstallBox.vue'
import ReportView from '../components/ReportView.vue'
import ShareBox from '../components/ShareBox.vue'

// Well-known servers that are in the directory, so a visitor can see a report before running a check.
const EXAMPLES = [
  { id: '2n7zkg9w49uh', name: 'Cloudflare Docs' },
  { id: '7qb6zbnnpnp4', name: 'Hugging Face' },
  { id: 'ysiwusq6kzqd', name: 'Microsoft Learn' },
]

const stats = ref<DirectoryStats>()
onMounted(() => void getStats().then((s) => (stats.value = s), () => undefined))
const gradeRows = computed(() => (['A', 'B', 'C', 'D', 'F'] as const).map((g) => ({ label: `Grade ${g}`, value: stats.value?.grades[g] ?? 0, to: { path: '/servers', query: { grade: g, open: '1' } } })))
const problemRows = computed(() => (stats.value?.issues ?? []).slice(0, 5).map((i) => ({ label: problemName(i), value: i.servers })))

const busy = ref(false)
const error = ref('')
const target = ref<Target>()
const result = ref<{ report: Report; log: Exchange[]; receipt?: Receipt }>()
const form = ref<InstanceType<typeof CheckForm>>()

const needsSignIn = computed(() => !!result.value?.report.auth?.required && !result.value.report.authenticated)
// MCP Check can sign in when the server has PKCE and lets new clients in without manual setup.
const canSignIn = computed(() => {
  const auth = result.value?.report.auth
  return !!auth?.authorizationEndpoint && !!auth.pkceS256 && !!(auth.clientIdMetadataDocuments || auth.dynamicRegistration)
})

async function onSignIn(url: string, token: string) {
  error.value = ''
  try {
    const s = await startSignIn(url, token)
    // Say plainly where the sign-in happens and who gets the token, before leaving the page.
    const ok = window.confirm(
      `You'll sign in at ${s.signInHost} (authorization server ${s.issuer}).\n\n` +
        `MCP Check will then send the token you get to ${s.tokenGoesTo} to check it.\n\n` +
        `Only continue if you trust ${s.tokenGoesTo} with that account.`,
    )
    if (ok) location.assign(s.authorizeUrl)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Sign-in could not be started. Please try again.'
  }
}

// Back from the server's sign-in page: pick up the token and run the check with it.
onMounted(async () => {
  const params = new URLSearchParams(location.search)
  if (params.get('signin') !== '1') return
  const url = params.get('url')
  history.replaceState(null, '', url ? `?url=${encodeURIComponent(url)}` : location.pathname)
  try {
    const signedIn = await claimSignIn()
    form.value?.useSignIn(signedIn.url, signedIn.accessToken)
    await form.value?.submit()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Sign-in could not be completed. Please try again.'
  }
})

async function onSubmit(t: Target, token: string) {
  busy.value = true
  error.value = ''
  try {
    const res = await checkServer(t, token)
    target.value = t
    result.value = { report: res.report, log: res.log, ...(res.receipt ? { receipt: res.receipt } : {}) }
    // Keep the URL in the address bar so the page can be refreshed or bookmarked (never the token).
    history.replaceState(null, '', `?url=${encodeURIComponent(t.url)}`)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Something went wrong. Please try again.'
  } finally {
    busy.value = false
  }
}
</script>
