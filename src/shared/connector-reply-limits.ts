// Split from connector-action-contract so CLI command specs can read the limits without loading zod.
// The most files one `orca bot reply` posts with its words.
export const CONNECTOR_REPLY_MAX_FILES = 10
// The most buttons one `orca bot reply` offers, and the longest label each takes (Slack's own cap).
export const CONNECTOR_REPLY_MAX_CHOICES = 10
export const CONNECTOR_REPLY_CHOICE_MAX_CHARS = 75
