import { formatBrowserPasskeyRequest } from '../../shared/browser/prompts/browser-passkey-request'
import { formatHttpAuthStatusLine } from './browser-auth-status-format'

export { formatBrowserActionEffects } from './browser-action-effects-format'
import { writeCliScreenshotTempFile } from '../screenshots/cli-screenshot-temp-file'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { formatBrowserAnnotationsAsMarkdown } from '../../shared/browser/annotations/browser-annotation-output'
import type {
  BrowserPasskeyRequest,
  BrowserProfileListResult,
  BrowserPdfResult,
  BrowserScreenshotResult,
  BrowserSnapshotResult,
  BrowserTabAnnotationsResult,
  BrowserTabCurrentResult,
  BrowserTabListResult,
  BrowserTabProfileCloneResult,
  BrowserTabProfileShowResult,
  BrowserTabShowResult
} from '../../shared/browser/runtime/runtime-browser-contracts'

export function formatSnapshot(result: BrowserSnapshotResult): string {
  // Older runtimes leave url and title unset.
  const location = [result.title, result.url].filter(Boolean).join(' — ')
  const statusLine = formatHttpAuthStatusLine(result.httpStatus, result.authNotice)
  const header = [
    `page: ${result.browserPageId}`,
    ...(location ? [location] : []),
    ...(statusLine ? [statusLine] : []),
    ...(result.passkeyRequest ? [formatPasskeyRequest(result.passkeyRequest)] : [])
  ].join('\n')
  const body = formatSnapshotBody(result.snapshot)
  const fallback = result.domFallback ? `\n\n${result.domFallback}` : ''
  return `${header}\n${body}${fallback}`
}

function formatPasskeyRequest({ origin }: BrowserPasskeyRequest): string {
  return formatBrowserPasskeyRequest(origin, 'dialog dismiss')
}

function formatSnapshotBody(snapshot: BrowserSnapshotResult['snapshot']): string {
  if (typeof snapshot === 'string') {
    return snapshot
  }
  if (snapshot.kind === 'full') {
    return `revision ${snapshot.revision} (whole tree)\n${snapshot.tree}`
  }
  if (snapshot.kind === 'unchanged') {
    return `revision ${snapshot.revision}: no change since revision ${snapshot.baseRevision}`
  }
  const change = snapshot.treeChange
  const summary = `revision ${snapshot.revision}: changes to revision ${snapshot.baseRevision}`
  if (!change) {
    return `${summary}; the tree lines are the same`
  }
  // 1-based so agents can count lines in the tree they already have.
  const first = change.startLine + 1
  const range =
    change.deleteCount === 1 ? `line ${first}` : `lines ${first}-${first + change.deleteCount - 1}`
  if (change.deleteCount === 0) {
    return [`${summary}; insert before line ${first}:`, ...change.lines].join('\n')
  }
  if (change.lines.length === 0) {
    return `${summary}; delete ${range}`
  }
  return [`${summary}; replace ${range} with:`, ...change.lines].join('\n')
}

export type SavedBrowserScreenshot = Omit<BrowserScreenshotResult, 'data'> & {
  path?: string
  expiresAt?: string
}

const BROWSER_SCREENSHOT_TEMP_DIR = {
  envVar: 'ORCA_BROWSER_SCREENSHOT_TMPDIR',
  dirName: 'orca-browser-screenshots'
}

// Base64 is unreadable to an agent and the host's disk may be another machine, so save it here.
export function saveBrowserScreenshot(
  response: RuntimeRpcSuccess<BrowserScreenshotResult>
): RuntimeRpcSuccess<SavedBrowserScreenshot> {
  const { data, ...result } = response.result
  if (!data) {
    return { ...response, result }
  }
  const saved = writeCliScreenshotTempFile(
    BROWSER_SCREENSHOT_TEMP_DIR,
    response.id,
    data,
    result.format === 'jpeg' ? 'jpg' : 'png'
  )
  return { ...response, result: { ...result, ...saved } }
}

export function saveBrowserPdf(
  response: RuntimeRpcSuccess<BrowserPdfResult>
): RuntimeRpcSuccess<{ path: string; expiresAt: string }> {
  const saved = writeCliScreenshotTempFile(
    BROWSER_SCREENSHOT_TEMP_DIR,
    response.id,
    response.result.data,
    'pdf'
  )
  return { ...response, result: saved }
}

export function formatScreenshot(result: SavedBrowserScreenshot): string {
  if (result.changed === false) {
    return 'Screenshot unchanged since the last --if-changed capture; nothing saved'
  }
  const legend = (result.annotations ?? []).map(
    (a) => `[${a.number}] @${a.ref} ${a.role}${a.name?.trim() ? ` "${a.name.trim()}"` : ''}`
  )
  return [`Screenshot saved to ${result.path} (${result.format})`, ...legend].join('\n')
}

export function formatTabList(
  result: BrowserTabListResult,
  options: { showProfile: boolean; scopedToWorktree: boolean }
): string {
  if (result.tabs.length === 0) {
    return options.scopedToWorktree
      ? 'No browser tabs open in the selected worktree. Use --worktree all to list every worktree.'
      : 'No browser tabs open.'
  }
  return result.tabs
    .map((t) => {
      const marker = t.active ? '* ' : '  '
      const profile = options.showProfile ? `  [${t.profileLabel ?? t.profileId ?? 'Unknown'}]` : ''
      const popup = t.openerBrowserPageId ? `  (popup opened by ${t.openerBrowserPageId})` : ''
      const unloaded = t.loaded === false ? '  (not loaded)' : ''
      const status =
        t.httpStatus !== undefined && t.httpStatus >= 400 ? `  [HTTP ${t.httpStatus}]` : ''
      return `${marker}[${t.index}] ${t.browserPageId}  ${t.title} — ${t.url}${profile}${popup}${unloaded}${status}`
    })
    .join('\n')
}

export function formatBrowserProfileList(result: BrowserProfileListResult): string {
  if (result.profiles.length === 0) {
    return 'No browser profiles found.'
  }
  const hasExplicitDefault = result.defaultProfileId !== undefined
  const defaultProfileId = result.defaultProfileId ?? 'default'
  return result.profiles
    .map((profile) => {
      const isDefault = hasExplicitDefault
        ? profile.id === defaultProfileId
        : profile.scope === 'default'
      const marker = isDefault ? '* ' : '  '
      const source = profile.source?.browserFamily ?? 'none'
      return `${marker}${profile.id}  ${profile.label}  ${profile.scope}  source:${source}`
    })
    .join('\n')
}

export function formatTabShow(result: BrowserTabShowResult | BrowserTabCurrentResult): string {
  const tab = result.tab
  return [
    `page: ${tab.browserPageId}`,
    `title: ${tab.title}`,
    `url: ${tab.url}`,
    ...(tab.httpStatus !== undefined && tab.httpStatus >= 400 ? [`status: ${tab.httpStatus}`] : []),
    `active: ${tab.active}`,
    `worktree: ${tab.worktreeId ?? 'unknown'}`,
    `profile: ${tab.profileLabel ?? tab.profileId ?? 'unknown'}`,
    ...(tab.openerBrowserPageId ? [`popup opened by: ${tab.openerBrowserPageId}`] : [])
  ].join('\n')
}

// The same text the tab's Copy button gives, so an agent reads what the user would send.
export function formatTabAnnotations(result: BrowserTabAnnotationsResult): string {
  return result.annotations.length > 0
    ? formatBrowserAnnotationsAsMarkdown(result.annotations)
    : `No unsent notes on tab ${result.tab.browserPageId}`
}

export function formatTabProfileShow(result: BrowserTabProfileShowResult): string {
  return [
    `page: ${result.browserPageId}`,
    `worktree: ${result.worktreeId ?? 'unknown'}`,
    `profileId: ${result.profileId ?? 'default'}`,
    `profile: ${result.profileLabel ?? result.profileId ?? 'default'}`
  ].join('\n')
}

export function formatTabProfileClone(result: BrowserTabProfileCloneResult): string {
  return `Cloned ${result.sourceBrowserPageId} to ${result.browserPageId} (${result.profileLabel ?? result.profileId ?? 'default'})`
}

/** Servers name the pages a paired desktop renders, which this host's setting never reaches. */
export function withClientHostedPagesNote(text: string, result: unknown): string {
  const note =
    result && typeof result === 'object' && 'clientHostedPagesNote' in result
      ? result.clientHostedPagesNote
      : undefined
  return typeof note === 'string' && note ? `${text}\n${note}` : text
}
