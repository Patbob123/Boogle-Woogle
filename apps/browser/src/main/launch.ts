import { isLoadable } from './url'

export interface Launch {
  /** Web pages to open, from another program or the command line. */
  urls: string[]
  /** Asked for with `--private-window`. */
  private: boolean
}

/** What a command line asks for. Electron adds switches of its own, so anything unknown is ignored. */
export function parseLaunch(argv: readonly string[]): Launch {
  const args = argv.slice(1)
  return {
    urls: args.filter((a) => isLoadable(a)).map((a) => new URL(a).toString()),
    private: args.includes('--private-window'),
  }
}
