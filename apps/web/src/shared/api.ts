export interface BusinessProfile {
  name: string
  description: string | null
  photoVersion: string | null
  photoUrl: string | null
}

export interface Business extends BusinessProfile {
  id: string
  slug: string
  timeZone: string
  cashEnabled: boolean
  mercadoPagoEnabled: boolean
  holdMinutes: number
  whatsapp: string | null
  customerCancelMinutes: number | null
}

export interface Slot {
  startsAt: string
  endsAt: string
}

export interface ResourceBase {
  id: string
  name: string
  durationMinutes: number
  priceCents: number
}

export interface Availability {
  business: Business
  date: string
  today: string
  lastDate: string
  resources: (ResourceBase & { slots: (Slot & { mercadoPagoEnabled: boolean })[] })[]
}

export interface Hold extends Slot {
  bookingId: string
  token: string
  expiresAt: string
  priceCents: number
  cashEnabled: boolean
  mercadoPagoEnabled: boolean
  onlineQuote: { totalCents: number; priceCents?: number; serviceFeeCents?: number }
}

export interface ConfirmedBooking extends Slot {
  bookingId: string
  code: string
  bookingStatus: 'confirmed'
  paymentStatus: 'cash_due' | 'cash_paid' | 'online_paid'
  priceCents: number
  managementPath: string
}

export interface Session {
  admin: { id: string; email: string }
  businesses: { id: string; slug: string; name: string }[]
  platformOperator: boolean
}

export type BookingStatus = 'pending' | 'confirmed' | 'expired' | 'cancelled'
export type PaymentStatus = 'awaiting_method' | 'cash_due' | 'cash_paid' | 'online_pending' | 'online_paid' | 'online_refunded'

export interface OnlinePayment {
  provider: 'nave' | 'mercadopago'
  status: 'starting' | 'pending' | 'rejected' | 'expired' | 'approved' | 'late_approved' | 'cancelled'
    | 'refund_pending' | 'refunded' | 'partially_refunded' | 'charged_back'
  businessSlug: string
  bookingStatus: BookingStatus
  amountCents: number
  checkoutUrl: string | null
  managementPath: string | null
}

export interface AdminOnlinePayment extends Omit<OnlinePayment, 'checkoutUrl' | 'managementPath'> {
  reference: string | null
  orderId: string
  canRefund: boolean
  canRefresh: boolean
}

export interface AgendaBooking extends Slot {
  bookingId: string
  code: string | null
  resourceId: string
  resourceName: string
  bookingStatus: BookingStatus
  paymentStatus: PaymentStatus | null
  priceCents: number
  customerName: string | null
  cancellationReason?: string | null
  source?: 'web' | 'manual'
}

export interface ManagedBooking extends Slot {
  code: string
  businessSlug: string
  businessName: string
  resourceName: string
  timeZone: string
  bookingStatus: BookingStatus
  paymentStatus: PaymentStatus | null
  priceCents: number
  cancellation: {
    allowed: boolean
    cutoffAt: string | null
    reason: 'disabled' | 'deadline' | 'paid' | 'cancelled' | null
  }
  whatsapp: string | null
}

export interface SearchBooking extends AgendaBooking {
  date: string
  timeZone: string
  customerEmail: string | null
  customerPhone: string | null
  onlinePayment: boolean
}

export interface SearchBookingsResult {
  bookings: SearchBooking[]
  total: number
  page: number
  pageSize: number
}

export interface BookingNotice {
  id: string
  kind: 'confirmed' | 'cancelled'
  status: 'pending' | 'sending' | 'sent' | 'failed'
  attempts: number
  createdAt: string
  sentAt: string | null
  deliveryChannel: 'preview' | 'smtp' | null
}

interface AgendaOccupationBase extends Slot {
  id: string
  resourceId: string
  resourceName: string
  title: string
}

export type AgendaOccupation = AgendaOccupationBase & (
  | { kind: 'block' }
  | { kind: 'fixed'; seriesId: string; occurrenceDate: string }
)

export interface AgendaData {
  date: string
  timeZone: string
  today: string
  lastDate: string
  bookingClosed: boolean
  bookings: AgendaBooking[]
  resources: ResourceBase[]
  occupancies: AgendaOccupation[]
}

export interface ScheduleConflict extends Slot {
  date: string
  resourceId: string
  kind: 'booking' | 'block' | 'fixed'
}

export interface WeeklyRule {
  weekday: number
  startMinute: number
  endMinute: number
}

export type SettingsResource = ResourceBase & { rules: WeeklyRule[] }

export interface ClubBookingStatus {
  clubPaused: boolean
  operatorPaused: boolean
  closed: boolean
}

export interface SettingsData {
  business: Business & { bookingStatus: ClubBookingStatus }
  resources: SettingsResource[]
  mercadoPagoConfigured: boolean
}

export type FieldErrors = Record<string, string>

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: FieldErrors,
    readonly details?: { conflicts?: ScheduleConflict[] },
  ) {
    super(message)
  }
}

export async function api<T>(path: string, options: {
  method?: string
  body?: unknown
  token?: string
  signal?: AbortSignal
  keepalive?: boolean
} = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' })
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)

  const response = await fetch(`/api${path}`, {
    method: options.method,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers,
    signal: options.signal,
    keepalive: options.keepalive,
    cache: 'no-store',
  })

  if (response.status === 204) return undefined as T
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload) {
    const detail = payload?.error
    throw new ApiError(
      response.status,
      detail?.code || 'UNAVAILABLE',
      detail?.message || 'El servicio no respondió. Volvé a intentar.',
      detail?.fieldErrors,
      detail?.details,
    )
  }
  return payload as T
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'No pudimos conectar. Volvé a intentar.'
}

export function withDate(path: string, date: string | null) {
  return date ? `${path}?${new URLSearchParams({ date })}` : path
}

export const publicBusinessesPath = '/public/businesses'

export function publicPath(slug: string) {
  return `${publicBusinessesPath}/${encodeURIComponent(slug)}`
}

export function clubPhotoUrl({ slug, photoVersion, photoUrl }: Pick<Business, 'slug' | 'photoVersion' | 'photoUrl'>) {
  if (photoUrl) return photoUrl
  return photoVersion ? `/api${publicPath(slug)}/photo/${encodeURIComponent(photoVersion)}` : undefined
}

export function adminPath(id: string) {
  return `/admin/businesses/${encodeURIComponent(id)}`
}
