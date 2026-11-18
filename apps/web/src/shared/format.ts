const locale = 'es-AR'
const dateOptions = { timeZone: 'UTC' }
const shortDay = new Intl.DateTimeFormat(locale, { ...dateOptions, weekday: 'short' })
const fullDay = new Intl.DateTimeFormat(locale, {
  ...dateOptions,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const monthName = new Intl.DateTimeFormat(locale, { ...dateOptions, month: 'short' })
const currency = new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

function calendarDate(date: string) {
  return new Date(`${date}T00:00:00Z`)
}

export function formatDay(date: string) {
  return fullDay.format(calendarDate(date))
}

export function formatInstantDay(date: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(date))
}

export function dateTab(date: string) {
  const value = calendarDate(date)
  return { day: shortDay.format(value).replace('.', ''), number: value.getUTCDate(), month: monthName.format(value) }
}

export function addDays(date: string, days: number) {
  const value = calendarDate(date)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export const datePattern = /^\d{4}-\d{2}-\d{2}$/

export function isCalendarDate(value: string): boolean {
  if (!datePattern.test(value)) return false
  const date = calendarDate(value)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function formatHour(date: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(date))
}

export function formatPrice(cents: number) {
  return currency.format(cents / 100)
}

export function whatsappLink(phone?: string | null) {
  if (!phone) return null
  const digits = phone.replace(/[^0-9]/g, '')
  return /^\d{8,15}$/.test(digits) ? `https://wa.me/${digits}` : null
}
