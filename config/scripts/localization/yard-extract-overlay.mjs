import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

// Replays the fork's locale delta as the yard-locales overlay. For each locale file, compare
// upstreamRef against the fork's effective catalog (its locales file with yard-locales merged on
// top) and keep every key the fork adds or changes. Brand-only differences (Orca -> Yard, which
// the runtime translate layer handles) are skipped.
//
// Usage: node config/scripts/localization/yard-extract-overlay.mjs <upstream-ref> [fork-ref]
// Then restore the upstream locale files: git checkout <upstream-ref> -- src/renderer/src/i18n/locales/

const [, , upstreamRef, forkRef = 'HEAD'] = process.argv
const LOCALES_DIR = 'src/renderer/src/i18n/locales'
const OVERLAY_DIR = 'src/renderer/src/i18n/yard-locales'

if (!upstreamRef) {
  console.error('Usage: yard-extract-overlay.mjs <upstream-ref> [fork-ref]')
  process.exit(1)
}

function git(args, optional = false) {
  try {
    return execFileSync('git', args, {
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore']
    }).toString('utf8')
  } catch (error) {
    if (optional) {
      return undefined
    }
    throw error
  }
}

function listLocaleFiles(ref) {
  return git(['ls-tree', '--name-only', `${ref}:${LOCALES_DIR}`])
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.endsWith('.json'))
}

function readGitJson(ref, file, optional = true) {
  const text = git(['show', `${ref}:${path.posix.join(LOCALES_DIR, file)}`], optional)
  return text === undefined ? undefined : JSON.parse(text)
}

function readForkOverlay(ref, file) {
  const text = git(['show', `${ref}:${path.posix.join(OVERLAY_DIR, file)}`], true)
  return text === undefined ? undefined : JSON.parse(text)
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function applyOverlay(catalog, overlay) {
  if (!isPlainObject(overlay)) {
    return catalog
  }
  for (const [key, value] of Object.entries(overlay)) {
    if (!isPlainObject(value) && typeof value !== 'string') {
      continue
    }
    if (isPlainObject(value) && isPlainObject(catalog[key])) {
      applyOverlay(catalog[key], value)
    } else {
      catalog[key] = value
    }
  }
  return catalog
}

// Mirrors renameOrcaBrand in src/shared/i18n/yard-locale-overlay.ts; keep in sync.
function renameOrcaBrand(value) {
  return value.includes('Orca') ? value.replace(/\bOrca(s?)\b/g, 'Yard$1') : value
}

// A fork value the runtime brand rename already derives from upstream needs no overlay entry.
function isBrandOnlyDiff(upstreamValue, forkValue) {
  return (
    typeof upstreamValue === 'string' &&
    typeof forkValue === 'string' &&
    renameOrcaBrand(upstreamValue) === forkValue
  )
}

function countLeaves(value) {
  if (typeof value === 'string') {
    return 1
  }
  if (!isPlainObject(value)) {
    return 0
  }
  return Object.values(value).reduce((count, child) => count + countLeaves(child), 0)
}

function collectDiff(upstream, fork, prefix = '', entries = []) {
  for (const [key, forkValue] of Object.entries(fork)) {
    const keyPath = prefix ? `${prefix}.${key}` : key
    const upstreamValue = upstream?.[key]
    if (upstreamValue === undefined) {
      entries.push({ key: keyPath, kind: 'added', forkValue })
    } else if (typeof forkValue === 'string' || typeof upstreamValue === 'string') {
      if (forkValue !== upstreamValue) {
        entries.push({
          key: keyPath,
          kind: isBrandOnlyDiff(upstreamValue, forkValue) ? 'brand-only' : 'modified',
          forkValue
        })
      }
    } else if (isPlainObject(forkValue) && isPlainObject(upstreamValue)) {
      collectDiff(upstreamValue, forkValue, keyPath, entries)
    }
  }
  return entries
}

function buildOverlayNode(entries) {
  const root = {}
  for (const entry of entries) {
    if (entry.kind === 'brand-only') {
      continue
    }
    const parts = entry.key.split('.')
    let cursor = root
    for (const part of parts.slice(0, -1)) {
      if (!isPlainObject(cursor[part])) {
        cursor[part] = {}
      }
      cursor = cursor[part]
    }
    cursor[parts.at(-1)] = entry.forkValue
  }
  return root
}

async function main() {
  const files = [...new Set([...listLocaleFiles(forkRef), ...listLocaleFiles(upstreamRef)])].sort()
  const summary = {}

  for (const file of files) {
    const forkBase = readGitJson(forkRef, file) ?? {}
    const forkOverlay = readForkOverlay(forkRef, file)
    const effectiveFork = forkOverlay
      ? applyOverlay(structuredClone(forkBase), forkOverlay)
      : forkBase
    const upstream = readGitJson(upstreamRef, file) ?? {}
    const entries = collectDiff(upstream, effectiveFork)
    const overlay = buildOverlayNode(entries)
    const overlayPath = path.join(OVERLAY_DIR, file)

    if (Object.keys(overlay).length === 0) {
      await fs.rm(overlayPath, { force: true })
    } else {
      await fs.mkdir(OVERLAY_DIR, { recursive: true })
      await fs.writeFile(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8')
    }

    const added = entries.filter((entry) => entry.kind === 'added')
    const modified = entries.filter((entry) => entry.kind === 'modified')
    const brandOnly = entries.filter((entry) => entry.kind === 'brand-only')
    summary[file] = {
      addedKeys: added.reduce((count, entry) => count + countLeaves(entry.forkValue), 0),
      modifiedKeys: modified.reduce((count, entry) => count + countLeaves(entry.forkValue), 0),
      overlayKeys: [...added, ...modified].reduce(
        (count, entry) => count + countLeaves(entry.forkValue),
        0
      ),
      brandOnlySkipped: brandOnly.reduce((count, entry) => count + countLeaves(entry.forkValue), 0)
    }
  }

  console.log(JSON.stringify(summary, null, 2))
  console.log(
    `\nOverlay written to ${OVERLAY_DIR}. Restore upstream locale files with: git checkout ${upstreamRef} -- ${LOCALES_DIR}/`
  )
}

await main()
