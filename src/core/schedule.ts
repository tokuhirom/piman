export interface EventLink {
  label: string
  url: string
  kind?: string
}
export interface ScheduleEvent {
  id: string
  title: string
  start: string
  end: string
  links: EventLink[]
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** AIが書いたファイルなので、壊れた予定は飛ばし、読めるものだけを返す */
export function parseSchedule(src: string): { events: ScheduleEvent[]; error: boolean } {
  let data: unknown
  try {
    data = JSON.parse(src)
  } catch {
    return { events: [], error: true }
  }
  const list = (data as { events?: unknown } | null)?.events
  if (!Array.isArray(list)) return { events: [], error: true }
  let error = false
  const events: ScheduleEvent[] = []
  for (const e of list as (Record<string, unknown> | null)[]) {
    if (!e || !str(e.id) || !str(e.title)) {
      error = true
      continue
    }
    const links = Array.isArray(e.links) ? (e.links as Record<string, unknown>[]) : []
    events.push({
      id: str(e.id),
      title: str(e.title),
      start: str(e.start),
      end: str(e.end),
      links: links
        .filter((l) => l && str(l.url))
        .map((l) => ({ label: str(l.label) || str(l.url), url: str(l.url), kind: str(l.kind) })),
    })
  }
  return { events: events.sort((a, b) => a.start.localeCompare(b.start)), error }
}
