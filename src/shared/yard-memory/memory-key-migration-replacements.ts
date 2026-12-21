// One-pass, prefix-safe identity token replacement for MEMORY.md metadata lines.

export type IdentityReplacement = { from: string; to: string }

export type IdentityReplacementResult = {
  text: string
  changed: boolean
  /** Non-metadata body lines that still mention an old token were intentionally left alone. */
  skippedBodyMentions: number
}

type TokenEntry = { token: string; replacement: string }

function buildTokens(replacements: readonly IdentityReplacement[]): TokenEntry[] {
  const mapping = new Map<string, string>()
  for (const { from, to } of replacements) {
    if (from && to && from !== to) {
      mapping.set(from, to)
    }
  }
  // Existing target tokens stay untouched, so `a` -> `a-fork` is idempotent when reapplied.
  for (const { to } of replacements) {
    if (to) {
      mapping.set(to, to)
    }
  }
  return [...mapping.entries()]
    .map(([token, replacement]) => ({ token, replacement }))
    .sort((left, right) => right.token.length - left.token.length)
}

function isTokenChar(char: string): boolean {
  return /[A-Za-z0-9_/:@%-]/.test(char)
}

function hasTokenBoundary(text: string, index: number, length: number): boolean {
  const before = index > 0 ? text[index - 1] : undefined
  const after = index + length < text.length ? text[index + length] : undefined
  return (
    (before === undefined || !isTokenChar(before)) && (after === undefined || !isTokenChar(after))
  )
}

function scanText(text: string, tokens: readonly TokenEntry[]): { text: string; changed: boolean } {
  if (tokens.length === 0 || text.length === 0) {
    return { text, changed: false }
  }
  let next = ''
  let changed = false
  let index = 0
  while (index < text.length) {
    const match = tokens.find(
      (entry) =>
        text.startsWith(entry.token, index) && hasTokenBoundary(text, index, entry.token.length)
    )
    if (match) {
      if (match.replacement !== match.token) {
        changed = true
      }
      next += match.replacement
      index += match.token.length
      continue
    }
    next += text[index]
    index += 1
  }
  return { text: changed ? next : text, changed }
}

function isIdentityMetadataLine(line: string): boolean {
  return /^\s*(?:>\s*)?(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:\*{1,2})?(?:\u9879\u76ee\u8eab\u4efd|\u9879\u76ee\s*ID|Project identity|Project ID)\s*[:\uFF1A]/i.test(
    line
  )
}

/**
 * Updates identity tokens only on the leading `>` metadata block and explicit identity metadata
 * lines. Fact body lines are never rewritten; mentions left there are counted for a warning.
 */
export function applyIdentityReplacements(
  text: string,
  replacements: readonly IdentityReplacement[]
): IdentityReplacementResult {
  if (replacements.length === 0) {
    return { text, changed: false, skippedBodyMentions: 0 }
  }
  const tokens = buildTokens(replacements)
  const lines = text.split('\n')
  const leadingHeader = new Set<number>()
  let headerIndex = 0
  while (headerIndex < lines.length) {
    const trimmed = lines[headerIndex]!.trim()
    if (trimmed === '' || trimmed.startsWith('>')) {
      leadingHeader.add(headerIndex)
      headerIndex += 1
    } else {
      break
    }
  }
  let changed = false
  let skippedBodyMentions = 0
  const nextLines = lines.map((line, index) => {
    if (leadingHeader.has(index) || isIdentityMetadataLine(line)) {
      const result = scanText(line, tokens)
      if (result.changed) {
        changed = true
      }
      return result.text
    }
    if (scanText(line, tokens).changed) {
      skippedBodyMentions += 1
    }
    return line
  })
  return {
    text: changed ? nextLines.join('\n') : text,
    changed,
    skippedBodyMentions
  }
}

/** Appends source index lines absent from the target, preserving target order/content. */
export function mergeMemoryIndexText(target: string, source: string): string {
  const lines = target.split(/\r?\n/)
  const seen = new Set(lines.map((line) => line.trim()).filter(Boolean))
  const appended: string[] = []
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const key = line.trim()
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    appended.push(line)
  }
  if (appended.length === 0) {
    return target
  }
  const base = target.length === 0 ? '' : target.endsWith('\n') ? target : `${target}\n`
  return `${base}${appended.join('\n')}\n`
}

export function warnSkippedBodyMentions(skippedBodyMentions: number, label: string): void {
  if (skippedBodyMentions > 0) {
    console.warn(
      `[yard-memory] left ${skippedBodyMentions} MEMORY.md body line(s) mentioning old identity tokens unchanged in ${label}`
    )
  }
}
