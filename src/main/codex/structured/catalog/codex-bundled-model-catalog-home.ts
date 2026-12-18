import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path'
import { expandLeadingHomePath } from '../../../filesystem/home-path-expansion'
import { readCodexTopLevelString } from '../../configuration/toml/config-toml-top-level-string'

export type CodexBundledCatalogHome = {
  path: string
  dispose: () => Promise<void>
}

function windowsHome(env: NodeJS.ProcessEnv | undefined): string {
  return process.platform === 'win32' ? homedir() : (env?.HOME ?? homedir())
}

/** A disposable empty Codex home keeps auth out, so the bundled catalog lists without network. */
export async function createCodexBundledCatalogHome(
  sourceHome: string,
  env?: NodeJS.ProcessEnv
): Promise<CodexBundledCatalogHome> {
  const home = await mkdtemp(join(tmpdir(), 'orca-codex-catalog-'))
  const dispose = async (): Promise<void> => {
    await rm(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(
      () => undefined
    )
  }
  try {
    const config = await readFile(join(sourceHome, 'config.toml'), 'utf8').catch(() => null)
    if (config !== null) {
      await writeFile(join(home, 'config.toml'), config)
      const catalog = readCodexTopLevelString(config, 'model_catalog_json')
      const expanded = catalog ? expandLeadingHomePath(catalog, windowsHome(env)) : null
      if (expanded && !isAbsolute(expanded)) {
        const destination = resolvePath(home, expanded)
        if (destination.startsWith(`${home}${sep}`)) {
          await mkdir(dirname(destination), { recursive: true })
          await copyFile(resolvePath(sourceHome, expanded), destination)
        }
      }
    }
    return { path: home, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
