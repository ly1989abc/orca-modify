import { readBrowserActionEffects } from '../../shared/browser/automation/browser-action-effects'
import { formatBrowserPasskeyRequest } from '../../shared/browser/prompts/browser-passkey-request'
import type { BrowserPasskeyRequest } from '../../shared/browser/runtime/runtime-browser-contracts'
import { formatHttpAuthStatusLine } from './browser-auth-status-format'

function formatPasskeyRequest({ origin }: BrowserPasskeyRequest): string {
  return formatBrowserPasskeyRequest(origin, 'dialog dismiss')
}

/** What an agent's page action caused, as lines after the action's own; empty when the runtime reported nothing. */
export function formatBrowserActionEffects(result: unknown): string {
  const effects = readBrowserActionEffects(result)
  if (!effects) {
    return ''
  }
  const lines: string[] = []
  if (effects.url !== undefined) {
    lines.push(`Now at ${effects.url} — ${effects.title ?? ''}`)
  } else if (effects.title !== undefined) {
    lines.push(`Title is now ${effects.title}`)
  }
  if (effects.loadError) {
    lines.push(`Load failed: ${effects.loadError}`)
  }
  const statusLine = formatHttpAuthStatusLine(effects.httpStatus, effects.authNotice)
  if (statusLine) {
    lines.push(statusLine)
  }
  for (const tab of effects.newTabs ?? []) {
    lines.push(
      tab.browserPageId
        ? `Opened tab ${tab.browserPageId}: ${tab.url}`
        : `Opening a new tab: ${tab.url} (not ready yet; find it with \`tab list\`)`
    )
  }
  for (const popup of effects.popups ?? []) {
    lines.push(
      popup.action === 'blocked'
        ? `Blocked a popup to ${popup.origin}`
        : popup.action === 'opened-external'
          ? `Opened ${popup.origin} in the system browser`
          : `Opened a popup window at ${popup.origin}`
    )
  }
  for (const download of effects.downloads ?? []) {
    lines.push(`Download started: ${download.filename} (from ${download.origin})`)
  }
  for (const error of effects.consoleErrors ?? []) {
    lines.push(`Console error: ${error}`)
  }
  if (effects.passkeyRequest) {
    lines.push(formatPasskeyRequest(effects.passkeyRequest))
  }
  if (effects.blockedPrint) {
    lines.push(
      `${effects.blockedPrint.origin} tried to open the system print dialog, which Orca blocked so it wouldn't take over the user's screen. To save the page as a PDF, run \`pdf\`.`
    )
  }
  if (effects.loading) {
    lines.push('Still loading; run `wait --load load`, then `snapshot`.')
  } else if (effects.page === undefined) {
    lines.push("Couldn't read the page; run `snapshot`.")
  } else if (effects.page === 'unchanged') {
    lines.push('(no changes)')
  } else if (effects.page) {
    lines.push(effects.page.full ? 'Page:' : 'Page changes:')
    lines.push(...effects.page.lines.map((line) => `  ${line}`))
    if (!effects.page.full && effects.page.removedLines > 0) {
      lines.push(
        `  (${effects.page.removedLines} ${effects.page.removedLines === 1 ? 'line' : 'lines'} removed)`
      )
    }
    if (effects.page.truncated) {
      lines.push('  … run `snapshot` for the rest')
    }
  }
  if (!effects.settled && !effects.loading) {
    lines.push('The page was still changing when this was read.')
  }
  return lines.length > 0 ? `\n${lines.join('\n')}` : ''
}
