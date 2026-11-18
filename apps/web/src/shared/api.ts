export interface Business {
  id: string
  slug: string
  name: string
  timeZone: string
  cashEnabled: boolean
  holdMinutes: number
  whatsapp: string | null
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
  resources: (ResourceBase & { slots: Slot[] })[]
}

export interface Hold extends Slot {
  bookingId: string
  token: string
  expiresAt: string
  priceCents: number
}

export interface ConfirmedBooking extends Slot {
  bookingId: string
  code: string
  bookingStatus: 'confirmed'
  paymentStatus: 'cash_due'
  priceCents: number
}

export interface Session {
  admin: { id: string; email: string }
  businesses: { id: string; slug: string; name: string }[]
}

export interface AgendaBooking extends Slot {
  bookingId: string
  code: string | null
  resourceId: string
  resourceName: string
  bookingStatus: 'pending' | 'confirmed' | 'expired' | 'cancelled'
  paymentStatus: 'awaiting_method' | 'cash_due' | 'cash_paid' | null
  priceCents: number
  customerName: string | null
  cancellationReason?: string | null
  source?: 'web' | 'manual'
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

export interface SettingsData {
  business: Business
  resources: SettingsResource[]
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
} = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' })
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)

  const response = await fetch(`/api${path}`, {
    method: options.method,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers,
    signal: options.signal,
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

export function publicPath(slug: string) {
  return `/public/businesses/${encodeURIComponent(slug)}`
}

export function adminPath(id: string) {
  return `/admin/businesses/${encodeURIComponent(id)}`
}
