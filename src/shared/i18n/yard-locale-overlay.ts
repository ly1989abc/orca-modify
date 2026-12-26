type Catalog = Record<string, unknown>

type CatalogNode = string | Catalog

function isCatalogNode(value: unknown): value is CatalogNode {
  return typeof value === 'string' || isOverlayObject(value)
}

function isOverlayObject(value: unknown): value is Catalog {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Deep-merges Yard's overlay on top of the upstream catalog; overlay strings replace, objects merge. */
export function applyYardLocaleOverlay(catalog: Catalog, overlay: CatalogNode): Catalog {
  if (!isOverlayObject(overlay)) {
    return catalog
  }
  for (const [key, overlayValue] of Object.entries(overlay)) {
    if (!isCatalogNode(overlayValue)) {
      continue
    }
    const baseValue = catalog[key]
    if (isOverlayObject(overlayValue) && isOverlayObject(baseValue)) {
      applyYardLocaleOverlay(baseValue, overlayValue)
    } else {
      catalog[key] = overlayValue
    }
  }
  return catalog
}

// Yard keeps upstream catalogs byte-identical and renames the Orca brand at runtime instead.
// Word-boundary, capital-O only: lowercase "orca" is the CLI command, paths and URLs (orca serve, ~/.orca, orca://).
// The optional trailing s covers the German genitive (Orcas Datenordner -> Yards).
export function renameOrcaBrand(value: string): string {
  return value.includes('Orca') ? value.replace(/\bOrca(s?)\b/g, 'Yard$1') : value
}
