<template>
  <div>
    <section aria-labelledby="method-title" class="max-w-3xl">
      <p class="font-mono text-[11px] uppercase tracking-[0.3em] text-emerald-300">Methodology</p>
      <h1 id="method-title" class="mt-4 text-4xl font-light tracking-tight md:text-5xl">How MCP Check grades a server.</h1>
      <p class="mt-4 text-base leading-relaxed text-silver">
        Every grade comes from the checks below, run the way a client would run them. The exact rule for every check is in the
        source, linked at the end, so you can see precisely why a server passed or failed and tell me if a check is wrong.
      </p>
    </section>

    <section class="mt-12 max-w-3xl space-y-4 text-sm leading-relaxed text-silver" aria-labelledby="score-title">
      <h2 id="score-title" class="text-xl font-light text-white">Score and grade</h2>
      <p>Each check passes, warns or fails, and has a weight. A pass earns its full weight, a warning half, a failure nothing. The score is what was earned out of what was possible, from 0 to 100.</p>
      <p>Checks that are only informational, or that couldn't be run (marked <span class="text-white">Not tested</span>, for example when a request got no response), don't count either way.</p>
      <dl class="grid grid-cols-5 gap-2 font-mono text-xs">
        <div v-for="g in bands" :key="g.grade" class="rounded-lg border border-white/10 px-3 py-2 text-center">
          <dt class="text-lg text-white">{{ g.grade }}</dt><dd>{{ g.range }}</dd>
        </div>
      </dl>
      <p>An A also means no serious security problem: failing <span class="text-white">Served over HTTPS</span> or <span class="text-white">Errors don't leak internals</span> holds the grade at B, whatever the score.</p>
    </section>

    <section class="mt-12 max-w-3xl" aria-labelledby="checks-title">
      <h2 id="checks-title" class="text-xl font-light text-white">The checks</h2>
      <div v-for="group in groups" :key="group.name" class="mt-6">
        <h3 class="font-mono text-[11px] uppercase tracking-[0.25em] text-silver">{{ group.name }}</h3>
        <p v-if="group.note" class="mt-2 text-sm text-silver">{{ group.note }}</p>
        <table class="mt-3 w-full text-sm">
          <thead class="sr-only"><tr><th>Check</th><th>Weight</th></tr></thead>
          <tbody class="divide-y divide-white/5 border-y border-white/10">
            <tr v-for="c in group.checks" :key="c.id">
              <td class="py-2.5 pr-4">
                <span class="text-white">{{ c.title }}</span>
                <span class="block text-xs text-silver">{{ c.what }}</span>
              </td>
              <td class="py-2.5 text-right font-mono text-xs text-silver whitespace-nowrap">weight {{ c.weight }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="mt-12 max-w-3xl space-y-4 text-sm leading-relaxed text-silver" aria-labelledby="signin-title">
      <h2 id="signin-title" class="text-xl font-light text-white">Servers that need sign-in</h2>
      <p>
        A server that asks for sign-in before listing its tools can only be graded on whether it answers and how it handles
        sign-in. Its grade is partial: the directory shows it with a lock and an “auth grade”, its badge says
        “sign-in”, and it isn't counted with fully graded servers in the statistics. Checking it signed in, with your own
        token, gives a full report (kept private, under a random link).
      </p>
    </section>

    <section class="mt-12 max-w-3xl space-y-4 text-sm leading-relaxed text-silver" aria-labelledby="directory-title">
      <h2 id="directory-title" class="text-xl font-light text-white">The directory</h2>
      <p>
        Every public server in the official MCP Registry is checked in the background: about 2,000 checks a day, spread
        evenly so no host gets a burst. Some of each day's checks always go to re-checking the servers with the oldest
        reports; the rest go to servers not yet checked. A server that can't be reached three times in a row is removed
        from the directory. Totals are refreshed every six hours, at
        <a href="/api/stats" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">/api/stats</a>,
        with one entry a day at
        <a href="/api/stats/history" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">/api/stats/history</a>.
        The directory itself is open too, a page at a time, at
        <a href="/api/servers?page=1" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">/api/servers?page=1</a>
        (add <span class="font-mono text-white">grade=A</span>, <span class="font-mono text-white">open=1</span> for no sign-in or <span class="font-mono text-white">current=1</span> for the current spec to filter, or <span class="font-mono text-white">sort=recent</span>).
      </p>
    </section>

    <section class="mt-12 max-w-3xl space-y-4 text-sm leading-relaxed text-silver" aria-labelledby="source-title">
      <h2 id="source-title" class="text-xl font-light text-white">The exact rules</h2>
      <ul class="list-disc space-y-1 pl-5">
        <li v-for="f in sources" :key="f.path">
          <a :href="`${REPO}/blob/main/${f.path}`" target="_blank" rel="noopener" class="font-mono text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">{{ f.path }}</a>
          — {{ f.what }}
        </li>
      </ul>
      <p>
        Think a check is wrong, or missing? <a :href="`${REPO}/issues/new`" target="_blank" rel="noopener" class="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">Open an issue</a>.
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
const REPO = 'https://github.com/DcodeNischal/mcp-check'

const bands = [
  { grade: 'A', range: '90–100' },
  { grade: 'B', range: '80–89' },
  { grade: 'C', range: '70–79' },
  { grade: 'D', range: '60–69' },
  { grade: 'F', range: '0–59' },
]

// Titles and weights as defined in src/checks (run.ts, tools.ts, auth.ts).
const groups = [
  {
    name: 'Protocol',
    checks: [
      { id: 'protocol.connect', title: 'Speaks MCP', weight: 10, what: 'Connects and completes the handshake as a client would.' },
      { id: 'protocol.version', title: 'Negotiates a real version', weight: 2, what: 'Agrees on a published protocol revision.' },
      { id: 'protocol.era', title: 'Speaks the current spec', weight: 3, what: 'The current revision passes; the one before it warns; older ones fail.' },
      { id: 'protocol.server-info', title: 'Identifies itself', weight: 2, what: 'Reports a name and version.' },
      { id: 'protocol.content-type', title: 'Correct response content types', weight: 1, what: 'Responses use application/json or text/event-stream.' },
      { id: 'protocol.notifications', title: 'Accepts notifications', weight: 1, what: 'Answers a notification with 202 Accepted.' },
      { id: 'protocol.unknown-method', title: 'Rejects unknown methods properly', weight: 2, what: 'An unknown method gets JSON-RPC error -32601.' },
      { id: 'protocol.result-type', title: 'Results declare resultType', weight: 1, what: 'Every result declares resultType, which the 2026-07-28 revision requires.' },
    ],
  },
  {
    name: 'Tools',
    checks: [
      { id: 'tools.listed', title: 'Tools listed', weight: 3, what: 'tools/list works; a server that lists no tools warns.' },
      { id: 'tools.descriptions', title: 'Every tool is described', weight: 3, what: 'Each tool has a description an agent can choose by.' },
      { id: 'tools.schemas', title: 'Input schemas are valid', weight: 3, what: 'Each input schema is valid JSON Schema.' },
      { id: 'tools.param-descriptions', title: 'Parameters are described', weight: 2, what: 'Pass at 90% of parameters described, warn at 50%, fail below.' },
      { id: 'tools.names', title: 'Tool names are valid and unique', weight: 2, what: 'Names use A–Z, 0–9, _ - . and appear once.' },
      { id: 'tools.annotations', title: 'Tools say whether they change things', weight: 2, what: 'Every tool declares readOnlyHint or destructiveHint (a warning, never a failure).' },
      { id: 'tools.output-schema', title: 'Output schemas are valid', weight: 1, what: 'Any declared output schema is valid.' },
      { id: 'tools.size', title: 'Tool list fits in an agent’s context', weight: 1, what: 'Tool definitions up to 30 KB pass, up to 100 KB warn, larger fail.' },
      { id: 'tools.unknown-tool', title: 'Handles calls to unknown tools', weight: 1, what: 'Calling a tool that doesn’t exist returns a clear error. Not tested if the server wants sign-in or payment before any call.' },
    ],
  },
  {
    name: 'Security',
    checks: [
      { id: 'security.https', title: 'Served over HTTPS', weight: 3, what: 'The endpoint uses HTTPS. Failing holds the grade at B.' },
      { id: 'security.origin', title: 'Rejects requests from other websites', weight: 3, what: 'A request with a foreign Origin header is refused while the same request without it works (the spec says servers must validate Origin).' },
      { id: 'security.error-leaks', title: 'Errors don’t leak internals', weight: 2, what: 'Error responses carry no stack traces or internal paths. Failing holds the grade at B.' },
    ],
  },
  {
    name: 'Speed',
    note: 'Measured from Cloudflare’s network, or from your machine on the command line.',
    checks: [
      { id: 'performance.connect', title: 'Connection speed', weight: 2, what: 'Connecting in under a second passes, under three warns, slower fails. A slow connection is timed twice and the faster one counts.' },
      { id: 'performance.list', title: 'tools/list speed', weight: 1, what: 'Same limits for listing tools, timed once.' },
    ],
  },
  {
    name: 'Sign-in',
    note: 'Only for servers that require sign-in, following the spec’s discovery path step by step.',
    checks: [
      { id: 'auth.challenge', title: 'Auth challenge points to its metadata', weight: 3, what: 'The 401 response carries a Bearer challenge with resource_metadata.' },
      { id: 'auth.resource-metadata', title: 'Protected resource metadata', weight: 3, what: 'The metadata is served and lists an authorization server.' },
      { id: 'auth.as-metadata', title: 'Authorization server metadata', weight: 3, what: 'Served, with an issuer that matches.' },
      { id: 'auth.pkce', title: 'PKCE with S256', weight: 3, what: 'The authorization server advertises S256.' },
      { id: 'auth.registration', title: 'Client registration', weight: 2, what: 'Clients can register themselves; Client ID Metadata Documents pass.' },
    ],
  },
]

const sources = [
  { path: 'src/checks/run.ts', what: 'protocol, security and speed checks' },
  { path: 'src/checks/tools.ts', what: 'tool checks' },
  { path: 'src/checks/auth.ts', what: 'sign-in checks' },
  { path: 'src/checks/grade.ts', what: 'score, grade bands and the B cap' },
]
</script>
