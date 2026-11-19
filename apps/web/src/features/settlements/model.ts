import { isCalendarDate } from '../../shared/format'

export type Frequency = 'daily' | 'weekly' | 'monthly'
export const frequencies: Record<Frequency, string> = { daily: 'Diaria', weekly: 'Semanal', monthly: 'Mensual' }
export type ServiceFee = { fixedCents: number; rateBps: number }

export interface SettlementPeriod {
  from: string
  to: string
}

export interface SettlementBusiness {
  id: string
  name: string
  slug: string
  frequency: Frequency
}

export interface Closing extends SettlementPeriod {
  id: string
  status: 'pending_transfer' | 'transferred' | 'balanced'
  netCents: number
  serviceFee: ServiceFee
  closedAt: string
  transferredOn: string | null
  transferReference: string | null
  transferredAmountCents?: number | null
  transferredAt?: string | null
}

export interface PaginationData {
  total: number
  page: number
  pageSize: number
}

export interface Report extends SettlementPeriod, PaginationData {
  frequency: Frequency
  serviceFee: ServiceFee
  totals: {
    onlinePendingCents: number
    availableCents: number
    estimatedServiceFeeCents: number
    pendingTransferCents: number
    transferredCents: number
    cashCollectedCents: number
    cashDueCents: number
  }
  closings: Closing[]
}

export type MovementKind = 'payment' | 'refund' | 'chargeback' | 'cash_commission'

export const movementKinds: Record<MovementKind, string> = {
  payment: 'Pago online',
  refund: 'Devolución',
  chargeback: 'Contracargo',
  cash_commission: 'Comisión sobre efectivo',
}

export interface SettlementLine {
  movementId: string
  bookingCode: string
  resourceName: string
  startsAt: string
  occurredAt: string
  effectiveOn: string
  provider: string
  reference: string
  kind: MovementKind
  grossCents: number
  providerFeeCents: number
  providerFeeBearer: 'club' | 'passevent'
  platformFeeCents: number
  netCents: number
}

export interface SettlementBreakdown {
  grossOnlineCents: number
  refundsCents: number
  chargebacksCents: number
  providerFeesCents: number
  providerFeesClubCents: number
  platformFeesCents: number
  cashFeesCents: number
  serviceFeeCents: number
  carryoverCents: number
  netCents: number
}

export interface SettlementPreview extends SettlementPeriod {
  previewToken: string
  serviceFee: ServiceFee
  totals: SettlementBreakdown
  lines: SettlementLine[]
}

export interface ClosingDetail {
  closing: Closing
  totals: SettlementBreakdown
  lines: SettlementLine[]
}

export interface LedgerMovement {
  id: string
  businessId: string
  businessName: string
  bookingCode: string
  provider: string
  reference: string
  kind: MovementKind
  occurredAt: string
  grossCents: number
  bankNetCents: number
  clubNetCents: number
  depositId: string | null
}

export interface LedgerDeposit {
  id: string
  provider: string
  reference: string
  creditedOn: string
  amountCents: number
  computedCents: number
  status: 'review' | 'reconciled'
  missingReferences: string[]
  conflictingReferences: string[]
  movementReferences: string[]
}

export const operatorPath = '/operator/settlements'

export function operatorBusinessPath(id: string) {
  return `${operatorPath}/businesses/${encodeURIComponent(id)}`
}

export function operatorClosingPath(id: string) {
  return `${operatorPath}/closings/${encodeURIComponent(id)}`
}

export const settlementTimeZone = 'America/Argentina/Buenos_Aires'

const currency = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })
const calendar = new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', dateStyle: 'medium' })
const instant = new Intl.DateTimeFormat('es-AR', { timeZone: settlementTimeZone, dateStyle: 'medium', timeStyle: 'short' })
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

export function financialInstant(date: string) {
  return instant.format(new Date(date))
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
