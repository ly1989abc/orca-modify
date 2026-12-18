import { readOrcaCliVersion } from './cli-version'

/** Answers `orca --version` / `-v` without loading the command-spec and handler graphs. */
export function handleCliVersionRequest(argv: readonly string[]): boolean {
  if (argv.length !== 1 || (argv[0] !== '--version' && argv[0] !== '-v')) {
    return false
  }
  const version = readOrcaCliVersion()
  if (!version) {
    process.stderr.write('Could not determine the Orca version for this build.\n')
    process.exitCode = 1
    return true
  }
  process.stdout.write(`${version}\n`)
  return true
}
