// Yard fork packaging identity: app id, product name, signing publisher, update feed and maintainer.
// Kept out of the upstream config so merges only replay the call-site seams there.

const YARD_APP_ID = 'com.lyhack.yard'
const YARD_PRODUCT_NAME = 'Yard'
const YARD_WIN_EXECUTABLE_NAME = 'Yard'
const YARD_PUBLISH_OWNER = 'ly1989abc'
const YARD_PUBLISH_REPO = 'orca-modify'
const YARD_LINUX_MAINTAINER = 'ly1989abc'

// Yard release signing identities only. Unset while releases are unsigned so app-update.yml omits
// publisherName instead of trusting upstream Orca subjects; set ORCA_WIN_PUBLISHER_NAMES to one
// name/CN/DN or a JSON array once Yard owns a signing identity.
function parseWindowsPublisherNames(raw) {
  const value = raw?.trim()
  if (!value) {
    return null
  }
  if (!value.startsWith('[')) {
    return [value]
  }
  const invalid = () =>
    new Error('ORCA_WIN_PUBLISHER_NAMES must be a publisher name or a JSON array of names')
  let names
  try {
    names = JSON.parse(value)
  } catch {
    throw invalid()
  }
  if (
    !Array.isArray(names) ||
    names.length === 0 ||
    names.some((name) => typeof name !== 'string' || name.trim().length === 0)
  ) {
    throw invalid()
  }
  return names.map((name) => name.trim())
}

function resolveYardBuilderOverrides({
  isWinDevChannel = false,
  devChannelRepo = null,
  env = process.env
} = {}) {
  const windowsPublisherNames = parseWindowsPublisherNames(env.ORCA_WIN_PUBLISHER_NAMES)
  return {
    appId: YARD_APP_ID,
    productName: YARD_PRODUCT_NAME,
    winExecutableName: YARD_WIN_EXECUTABLE_NAME,
    windowsPublisherOption:
      isWinDevChannel || windowsPublisherNames == null
        ? {}
        : { publisherName: windowsPublisherNames },
    linuxMaintainer: env.ORCA_LINUX_MAINTAINER?.trim() || YARD_LINUX_MAINTAINER,
    // Fork: app-update.yml points at our own releases so updates never come from upstream stablyai/orca.
    publishTarget: { owner: YARD_PUBLISH_OWNER, repo: devChannelRepo ?? YARD_PUBLISH_REPO }
  }
}

module.exports = {
  parseWindowsPublisherNames,
  resolveYardBuilderOverrides
}
