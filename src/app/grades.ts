/** Grade squares, the same everywhere a grade is shown. `ring` adds the outline large ones have. */
const STYLES: Record<string, [fill: string, ring: string]> = {
  A: ['bg-emerald-400/15 text-emerald-300', 'ring-1 ring-emerald-400/40'],
  B: ['bg-lime-400/15 text-lime-300', 'ring-1 ring-lime-400/40'],
  C: ['bg-amber-400/15 text-amber-300', 'ring-1 ring-amber-400/40'],
  D: ['bg-orange-400/15 text-orange-300', 'ring-1 ring-orange-400/40'],
  F: ['bg-rose-400/15 text-rose-300', 'ring-1 ring-rose-400/40'],
}

// A partial grade (sign-in needed) covers only reachability and sign-in, so it isn't coloured like a
// full grade: the letter stays, in neutral.
export function gradeStyle(grade: string, { partial = false, ring = false } = {}): string {
  if (partial) return 'bg-white/[0.04] text-silver ring-1 ring-white/20'
  const [fill, outline] = STYLES[grade] ?? ['bg-white/10 text-white', '']
  return ring ? `${fill} ${outline}` : fill
}

/** Checks said as the problem they found (check titles describe passing). */
export const PROBLEMS: Record<string, string> = {
  'security.origin': 'Accepts requests from any website',
  'protocol.era': 'Not on the current spec',
  'protocol.unknown-method': 'Mishandles unknown methods',
  'protocol.notifications': 'Doesn’t accept notifications',
  'tools.param-descriptions': 'Parameters without descriptions',
  'tools.annotations': 'Tools don’t say if they change things',
  'tools.unknown-tool': 'Mishandles calls to unknown tools',
  'tools.size': 'Tool list too big for an agent’s context',
  'tools.schemas': 'Invalid input schemas',
  'tools.descriptions': 'Tools without descriptions',
}
export const problemName = (issue: { id: string; title: string }) => PROBLEMS[issue.id] ?? `Not met: ${issue.title}`

export const percent = (part: number, whole: number) => {
  if (!whole) return '0%'
  const p = (part / whole) * 100
  return p > 0 && p < 1 ? '<1%' : p > 99 && p < 100 ? '>99%' : `${Math.round(p)}%`
}
