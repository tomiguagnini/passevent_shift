import { isCalendarDate } from '../../shared/format'

export type ServiceFee = { mode: 'visible' | 'internal'; rateBps: number }
export interface SettlementPeriod {
  from: string
  to: string
}

export interface SettlementBusiness {
  id: string
  name: string
  slug: string
  serviceFee: ServiceFee
}

export interface PaginationData {
  total: number
  page: number
  pageSize: number
}

export const operatorPath = '/operator/settlements'

export interface ClubTransfer {
  id: string
  transferredOn: string
  amountCents: number
  reference: string
}

export interface BalanceReport extends SettlementPeriod, PaginationData {
  balanceCents: number
  onlineCollectedCents: number
  cashCollectedCents: number
  transferredCents: number
  commissionCents?: number
  refundsPending?: boolean
  transfers: ClubTransfer[]
}

export function operatorBusinessPath(id: string) {
  return `${operatorPath}/businesses/${encodeURIComponent(id)}`
}

export const settlementTimeZone = 'America/Argentina/Buenos_Aires'

const currency = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })
const calendar = new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', dateStyle: 'medium' })
const argentinaCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: settlementTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
})

export function money(cents: number | bigint) {
  const exact = BigInt(cents)
  const whole = exact / 100n
  const rest = (exact < 0n ? -exact : exact) % 100n
  return currency.formatToParts(whole === 0n && exact < 0n ? -0 : whole)
    .map((part) => part.type === 'fraction' ? String(rest).padStart(2, '0') : part.value)
    .join('')
}

export function financialDay(date: string) {
  return calendar.format(new Date(`${date}T00:00:00Z`))
}

export function argentinaToday() {
  const parts = argentinaCalendar.formatToParts(new Date())
  const item = (name: string) => parts.find((part) => part.type === name)?.value
  return `${item('year')}-${item('month')}-${item('day')}`
}

export function isSettlementDate(value: string) {
  return isCalendarDate(value) && !value.startsWith('0000-')
}

export function amountInput(cents: number) {
  const digits = String(Math.abs(cents)).padStart(3, '0')
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)},${digits.slice(-2)}`
}

export function inputCents(value: string) {
  const parts = /^(-?\d+)(?:[,.](\d{1,2}))?$/.exec(value.trim())
  if (!parts) return null
  const cents = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

export function pageFrom(value: string | null) {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}
