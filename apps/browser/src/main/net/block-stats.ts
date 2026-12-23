import type { Db } from '../profile/db'

const DAY = 86_400_000

/** The local calendar day, as YYYY-MM-DD. */
function dayOf(ms: number): string {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export interface BlockCounts {
  today: number
  /** Today and the six days before it. */
  week: number
  total: number
}

/** How many ads and trackers were blocked, per day. Only numbers: never where. */
export class BlockStats {
  private pending = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** A page can cause hundreds of these a second, so they are written together a little later. */
  add(): void {
    this.pending++
    this.timer ??= setTimeout(() => this.flush(), 5000)
  }

  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.pending) return
    this.db
      .prepare(
        `INSERT INTO blocked (day, count) VALUES (?, ?)
        ON CONFLICT (day) DO UPDATE SET count = count + excluded.count`,
      )
      .run(dayOf(this.now()), this.pending)
    this.pending = 0
  }

  counts(): BlockCounts {
    this.flush()
    const today = dayOf(this.now())
    // Noon, so that a clock change in between can't move the start to another day.
    const start = dayOf(new Date(this.now()).setHours(12) - 6 * DAY)
    return this.db
      .prepare(
        `SELECT COALESCE(SUM(count), 0) AS total,
          COALESCE(SUM(count) FILTER (WHERE day = ?), 0) AS today,
          COALESCE(SUM(count) FILTER (WHERE day >= ?), 0) AS week
        FROM blocked`,
      )
      .get(today, start) as unknown as BlockCounts
  }
}
