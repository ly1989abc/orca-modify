import type { BrowserAuthNotice } from '../../shared/browser/runtime/runtime-browser-contracts'

function formatAuthProfile(notice: BrowserAuthNotice): string {
  const label = notice.profileLabel || notice.profileId
  const imported = notice.importedFrom ? `, imported from ${notice.importedFrom}` : ''
  return `profile "${label}"${imported}`
}

export function formatHttpAuthStatusLine(
  httpStatus: number | undefined,
  authNotice: BrowserAuthNotice | undefined
): string | undefined {
  if (authNotice) {
    const profile = formatAuthProfile(authNotice)
    const code = authNotice.httpStatus ?? httpStatus
    if (authNotice.kind === 'not-found-sign-in-prompt') {
      return code !== undefined
        ? `status: ${code} (page prompts to sign in; ${profile})`
        : `auth: page prompts to sign in (${profile})`
    }
    if (authNotice.kind === 'http-auth-error') {
      const reason = code === 403 ? 'access denied' : 'authentication required'
      return code !== undefined
        ? `status: ${code} (${reason}; ${profile})`
        : `auth: ${reason} (${profile})`
    }
    return `auth: sign-in page (${profile})`
  }
  if (httpStatus !== undefined && httpStatus >= 400) {
    return `status: ${httpStatus}`
  }
  return undefined
}
