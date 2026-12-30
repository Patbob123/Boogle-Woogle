const TAGS = 'https://registry.npmjs.org/-/package/electron/dist-tags'
/** Electron fixes security problems in its three newest major versions. */
const SUPPORTED_MAJORS = 3

export interface EngineState {
  current: string
  /** The newer version to update to; null if there is none, or it hasn't been checked. */
  next: string | null
  /** This major version doesn't get security fixes any more. */
  ended: boolean
  checked: boolean
}

const parts = (v: string): number[] => v.split('.').map(Number)

function isNewer(a: string, b: string): boolean {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** Compare our Electron with its published versions, `{ latest: '45.8.3', '45-x-y': '45.8.3', ... }`. */
export function engineState(current: string, tags: unknown): EngineState {
  const versions = (tags ?? {}) as Record<string, unknown>
  const release = (tag: string): string | null => {
    const v = versions[tag]
    return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : null
  }
  const latest = release('latest')
  if (!latest) throw new Error('no latest version in the answer')
  const [major = 0] = parts(current)
  const ended = (parts(latest)[0] ?? 0) - major >= SUPPORTED_MAJORS
  const target = ended ? latest : (release(`${major}-x-y`) ?? latest)
  return { current, next: isNewer(target, current) ? target : null, ended, checked: true }
}

/** Knows whether the engine boogle is built on has had updates, which are mostly security fixes. */
export class EngineUpdates {
  private state: EngineState

  constructor(
    current: string,
    private readonly fetch: (url: string) => Promise<Response>,
    private readonly onChange: () => void,
  ) {
    this.state = { current, next: null, ended: false, checked: false }
  }

  get(): EngineState {
    return this.state
  }

  async check(): Promise<void> {
    try {
      const res = await this.fetch(TAGS)
      if (!res.ok) throw new Error(`answered ${res.status}`)
      this.state = engineState(this.state.current, await res.json())
      this.onChange()
    } catch (e) {
      console.warn('Could not check for engine updates:', e instanceof Error ? e.message : e)
    }
  }
}
