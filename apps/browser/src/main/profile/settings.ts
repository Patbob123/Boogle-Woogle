import { Settings } from '@boogle/protocol'
import { type Db, transaction } from './db'

export class SettingsStore {
  private value: Settings

  constructor(
    private readonly db: Db,
    private readonly onChange: (s: Settings) => void = () => {},
  ) {
    const raw: Record<string, unknown> = {}
    const rows = db.prepare('SELECT key, value FROM settings').all() as {
      key: string
      value: string
    }[]
    for (const { key, value } of rows) {
      const field = Settings.shape[key as keyof Settings]
      try {
        // A value that no longer validates falls back to its default on its own.
        const parsed = field?.safeParse(JSON.parse(value))
        if (parsed?.success) raw[key] = parsed.data
      } catch {
        // Not JSON: use the default.
      }
    }
    this.value = Settings.parse(raw)
  }

  get(): Settings {
    return this.value
  }

  update(patch: Partial<Settings>): void {
    this.value = Settings.parse({ ...this.value, ...patch })
    const put = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    transaction(this.db, () => {
      for (const [k, v] of Object.entries(this.value)) put.run(k, JSON.stringify(v))
    })
    this.onChange(this.value)
  }
}
