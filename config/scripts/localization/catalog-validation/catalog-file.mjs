import fs from 'node:fs/promises'
import path from 'node:path'

// TypeScript 7 is a native CLI; AST consumers still need the legacy JavaScript API.
import ts from 'typescript-api'

const YARD_OVERLAY_DIR = 'yard-locales'

// Why: JSON.parse silently keeps the last duplicate key.
function collectDuplicateCatalogKeys(fileName, text) {
  const sourceFile = ts.parseJsonText(fileName, text)
  const duplicates = []
  const visit = (node, prefix) => {
    if (!ts.isObjectLiteralExpression(node)) {
      return
    }
    const seen = new Set()
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) {
        continue
      }
      const name = property.name.text
      const key = prefix ? `${prefix}.${name}` : name
      if (seen.has(name)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(property.getStart(sourceFile))
        duplicates.push(`${fileName}:${line + 1} ${key}`)
      }
      seen.add(name)
      visit(property.initializer, key)
    }
  }
  for (const statement of sourceFile.statements) {
    visit(statement.expression, '')
  }
  return duplicates
}

function parseCatalogText(fileName, text) {
  const duplicates = collectDuplicateCatalogKeys(fileName, text)
  if (duplicates.length > 0) {
    console.error('Localization catalog has duplicate keys; JSON keeps only the last value.')
    console.error('')
    console.error(duplicates.map((duplicate) => `- ${duplicate}`).join('\n'))
    return undefined
  }
  return JSON.parse(text)
}

export async function readCatalogFile(catalogPath) {
  const text = await fs.readFile(catalogPath, 'utf8')
  return parseCatalogText(path.basename(catalogPath), text)
}

function isCatalogObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function applyCatalogOverlay(catalog, overlay) {
  for (const [key, value] of Object.entries(overlay)) {
    if (isCatalogObject(value) && isCatalogObject(catalog[key])) {
      applyCatalogOverlay(catalog[key], value)
    } else {
      catalog[key] = value
    }
  }
  return catalog
}

// Yard's fork-only keys live in a sibling yard-locales overlay so locales/ stays byte-identical to upstream.
export function resolveOverlayCatalogPath(catalogPath) {
  return path.join(path.dirname(catalogPath), '..', YARD_OVERLAY_DIR, path.basename(catalogPath))
}

export async function readOptionalOverlayCatalog(catalogPath) {
  const overlayPath = resolveOverlayCatalogPath(catalogPath)
  let text
  try {
    text = await fs.readFile(overlayPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return undefined
    }
    throw error
  }
  const overlay = parseCatalogText(path.basename(overlayPath), text)
  if (overlay === undefined) {
    throw new Error(`Yard locale overlay failed validation: ${overlayPath}`)
  }
  if (!isCatalogObject(overlay)) {
    throw new Error(`Yard locale overlay must be a JSON object: ${overlayPath}`)
  }
  return overlay
}

/** Reads a locale catalog with the yard-locales overlay (if any) deep-merged on top. */
export async function readCatalogWithOverlay(catalogPath) {
  const catalog = await readCatalogFile(catalogPath)
  if (catalog === undefined) {
    return undefined
  }
  const overlay = await readOptionalOverlayCatalog(catalogPath)
  return overlay === undefined ? catalog : applyCatalogOverlay(catalog, overlay)
}
