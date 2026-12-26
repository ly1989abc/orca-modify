import { describe, expect, it } from 'vitest'
import { createOrcaI18n } from './orca-i18n-instance'
import { applyYardLocaleOverlay, renameOrcaBrand } from './yard-locale-overlay'

describe('applyYardLocaleOverlay', () => {
  it('deep-merges overlay additions into the upstream catalog', () => {
    const catalog = { existing: { a: 'upstream-a' } }
    const merged = applyYardLocaleOverlay(catalog, { existing: { b: 'yard-b' }, added: 'new' })
    expect(merged).toEqual({ existing: { a: 'upstream-a', b: 'yard-b' }, added: 'new' })
  })

  it('replaces overlay strings over upstream values', () => {
    const catalog = { existing: { a: 'upstream-a' } }
    const merged = applyYardLocaleOverlay(catalog, { existing: { a: 'yard-a' } })
    expect(merged).toEqual({ existing: { a: 'yard-a' } })
  })

  it('keeps the catalog untouched for a non-object overlay', () => {
    const catalog = { existing: 'value' }
    expect(applyYardLocaleOverlay(catalog, 'not-an-object')).toBe(catalog)
  })
})

describe('renameOrcaBrand', () => {
  it('renames the capitalized brand inside sentences', () => {
    expect(renameOrcaBrand('打开 Orca')).toBe('打开 Yard')
    expect(renameOrcaBrand('Restart Orca to apply')).toBe('Restart Yard to apply')
  })

  it('renames the German genitive form Orcas', () => {
    expect(renameOrcaBrand('Orcas Datenordner')).toBe('Yards Datenordner')
  })

  it('leaves lowercase CLI commands, paths and URLs intact', () => {
    expect(renameOrcaBrand('orca serve')).toBe('orca serve')
    expect(renameOrcaBrand('~/.orca config')).toBe('~/.orca config')
    expect(renameOrcaBrand('orca://pair?x=1')).toBe('orca://pair?x=1')
  })

  it('leaves embedded words and brand-free strings intact', () => {
    expect(renameOrcaBrand('OpenOrca model')).toBe('OpenOrca model')
    expect(renameOrcaBrand('no brand here')).toBe('no brand here')
  })
})

describe('createOrcaI18n with Yard overlay', () => {
  const upstreamZh = {
    tray: { openOrca: '打开 Orca' },
    settings: { title: '设置' }
  }
  const yardZhOverlay = {
    settings: { yardOnly: '记忆主副本' },
    tray: { openOrca: '打开 Yard' }
  }

  function createTestI18n(catalogs: Record<string, Record<string, unknown>>) {
    return createOrcaI18n({
      loadCatalog: (language) => Promise.resolve(catalogs[language]),
      englishResources: { tray: { openOrca: 'Open Orca' } }
    })
  }

  it('serves overlay keys, overrides and runtime brand rename after a language switch', async () => {
    const zh = applyYardLocaleOverlay(JSON.parse(JSON.stringify(upstreamZh)), yardZhOverlay)
    const orcaI18n = createTestI18n({ zh })
    expect(orcaI18n.translate('tray.openOrca', 'Open Orca')).toBe('Open Yard')
    await orcaI18n.i18n.changeLanguage('zh')
    expect(orcaI18n.translate('tray.openOrca', 'Open Orca')).toBe('打开 Yard')
    expect(orcaI18n.translate('settings.yardOnly', 'memory host')).toBe('记忆主副本')
  })

  it('falls back to the call-site default for keys missing from both catalogs', async () => {
    const orcaI18n = createTestI18n({ zh: JSON.parse(JSON.stringify(upstreamZh)) })
    await orcaI18n.i18n.changeLanguage('zh')
    expect(orcaI18n.translate('missing.key', 'fallback text')).toBe('fallback text')
  })
})
