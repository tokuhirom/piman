/** 日付は端末のタイムゾーンの YYYY-MM-DD 文字列で扱う */
const pad = (n: number) => String(n).padStart(2, '0')

export const toDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const today = () => toDate(new Date())

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return toDate(new Date(y, m - 1, d + days))
}

export function isDate(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s
}

/** 2026-12-25T08:20:00+09:00 の形 */
export function timestamp(d = new Date()): string {
  const off = -d.getTimezoneOffset()
  const abs = Math.abs(off)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  return `${toDate(d)}T${time}${off < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const WEEK = '日月火水木金土'
export function weekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return WEEK[new Date(y, m - 1, d).getDay()]
}

export function formatDate(date: string, base = today()): string {
  if (!isDate(date)) return date
  if (date === base) return '今日'
  if (date === addDays(base, 1)) return '明日'
  if (date === addDays(base, -1)) return '昨日'
  const [y, m, d] = date.split('-').map(Number)
  const short = `${m}/${d}（${weekday(date)}）`
  return date.slice(0, 4) === base.slice(0, 4) ? short : `${y}/${short}`
}

/** 「@明日」のような書き方を実際の日付に直す */
export function expandRelativeDates(text: string, base = today()): string {
  const days: Record<string, number> = { 今日: 0, 明日: 1, 明後日: 2, 来週: 7 }
  return text.replace(
    /(^|\s)@(今日|明日|明後日|来週)(?=\s|$)/g,
    (_, sp: string, word: string) => `${sp}@${addDays(base, days[word])}`,
  )
}
