import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, ApiError, errorMessage } from '../../shared/api'
import type { ClubBookingStatus } from '../../shared/api'
import { Button, Notice, SelectField } from '../../shared/ui'
import { bookingStatusLabel, ClubBookingControls } from './ClubBookingControls'

type Club = { id: string; name: string; bookingStatus: ClubBookingStatus }

export function OperatorClubs({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [params, setParams] = useSearchParams()
  const [clubs, setClubs] = useState<Club[]>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    setError('')
    api<{ businesses: Club[] }>('/operator/businesses', { signal: request.signal }).then(({ businesses }) => {
      if (!request.signal.aborted) setClubs(businesses)
    }).catch((cause: unknown) => {
      if (request.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    })
    return () => request.abort()
  }, [onSessionExpired, retry])

  if (error) return <div className="form-stack">
    <Notice tone="error">{error}</Notice>
    <Button variant="secondary" onClick={() => setRetry((value) => value + 1)}>Reintentar</Button>
  </div>
  if (!clubs) return <Notice>Cargando clubes…</Notice>
  const selected = clubs.find(({ id }) => params.get('operatorClub') === id) ?? clubs[0]
  if (!selected) return <Notice>Todavía no hay clubes registrados.</Notice>

  return (
    <div className="form-stack">
      <div className="operator-toolbar">
        <SelectField id="operator-booking-club" label="Club" value={selected.id}
          onChange={(event) => setParams({ operatorClub: event.target.value })}>
          {clubs.map(({ id, name, bookingStatus }) => <option key={id} value={id}>
            {name} · {bookingStatusLabel(bookingStatus)}
          </option>)}
        </SelectField>
      </div>
      <ClubBookingControls key={selected.id} operator businessId={selected.id} name={selected.name} status={selected.bookingStatus}
        onSessionExpired={onSessionExpired} onSaved={(bookingStatus) => setClubs((current) => current?.map((club) => (
          club.id === selected.id ? { ...club, bookingStatus } : club
        )))} />
    </div>
  )
}
