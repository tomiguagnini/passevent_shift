import { useId, useState } from 'react'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { ClubBookingStatus } from '../../shared/api'
import { Button, Dialog, Notice } from '../../shared/ui'

type Control = keyof ClubBookingStatus

export function bookingStatusLabel({ clubPaused, operatorPaused, closed }: ClubBookingStatus) {
  return closed ? 'Clausurado' : clubPaused || operatorPaused ? 'En pausa' : 'Disponible para reservas'
}

export function ClubBookingControls({ businessId, name, status, operator = false, disabled, onSaved, onSessionExpired }: {
  businessId: string
  name: string
  status: ClubBookingStatus
  operator?: boolean
  disabled?: boolean
  onSaved: (status: ClubBookingStatus) => void
  onSessionExpired: () => void
}) {
  const heading = useId()
  const description = useId()
  const [action, setAction] = useState<{ control: Control; enabled: boolean; label: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pauseControl = operator ? 'operatorPaused' : 'clubPaused'
  const pauseLabel = status[pauseControl] ? 'Levantar pausa' : 'Pausar reservas'
  const closureLabel = status.closed ? 'Revertir clausura' : 'Clausurar club'
  const paused = status.clubPaused || status.operatorPaused
  const pauseSource = status.clubPaused && status.operatorPaused ? 'el club y PassEvent'
    : status.operatorPaused ? 'PassEvent' : 'el club'

  function review(control: Control, label: string) {
    setAction({ control, label, enabled: !status[control] })
    setError('')
    setNotice('')
  }

  async function save() {
    if (!action || busy) return
    setBusy(true)
    setError('')
    try {
      const path = operator ? `/operator/businesses/${encodeURIComponent(businessId)}` : adminPath(businessId)
      const result = await api<ClubBookingStatus>(`${path}/booking-status`, {
        method: 'PATCH', body: operator ? { control: action.control, enabled: action.enabled } : { enabled: action.enabled },
      })
      onSaved(result)
      setAction(undefined)
      setNotice(action.control === 'closed'
        ? action.enabled ? 'Clausuraste el club.' : 'Revertiste la clausura.'
        : action.enabled ? 'Pausaste las reservas públicas.' : 'Levantaste la pausa.')
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel booking-status-panel" aria-labelledby={heading}>
      <div className="section-heading">
        <h2 id={heading}>{operator ? name : 'Reservas públicas'}</h2>
        <span className={`status-pill status-${status.closed ? 'error' : paused ? 'warning' : 'success'}`}>
          {bookingStatusLabel(status)}
        </span>
      </div>
      {status.closed && <p>PassEvent clausuró el club. La ficha está oculta y se detuvo la carga de turnos nuevos.</p>}
      {paused && <p>Reservas públicas pausadas por {pauseSource}.</p>}
      {!status.closed && !paused && <p className="muted">La ficha aparece en Clubes cuando hay horarios reservables y un medio de pago habilitado.</p>}
      {(!status.closed || operator) && <div className="inline-actions">
        {!status.closed && <Button variant="secondary" disabled={disabled} onClick={() => review(pauseControl, pauseLabel)}>{pauseLabel}</Button>}
        {operator && <Button variant={status.closed ? 'secondary' : 'plain'} onClick={() => review('closed', closureLabel)}>{closureLabel}</Button>}
      </div>}
      {notice && <Notice tone="success">{notice}</Notice>}
      {action && <Dialog title={action.label} describedBy={description} onDismiss={() => { if (!busy) setAction(undefined) }}>
        <div className="form-stack">
          <p id={description}><strong>{name}.</strong>{' '}{action.enabled
            ? action.control === 'closed'
              ? 'Se ocultará la ficha pública y se detendrá la carga de turnos nuevos, inclusive en recepción.'
              : 'La ficha se ocultará y los jugadores no podrán reservar desde la web.'
            : action.control === 'closed'
              ? 'Recepción podrá cargar turnos. Si hay una pausa activa, la ficha pública seguirá oculta hasta que se levante.'
              : 'La ficha podrá volver a aparecer cuando se levanten todas las pausas y el club tenga horarios reservables.'}
            {action.enabled && ' Las retenciones pendientes vencerán. Los turnos confirmados se podrán gestionar desde la agenda.'}
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="inline-actions">
            <Button variant="secondary" data-initial-focus disabled={busy} onClick={() => setAction(undefined)}>Volver</Button>
            <Button variant={action.enabled ? 'danger' : 'primary'} busy={busy} onClick={() => void save()}>{action.label}</Button>
          </div>
        </div>
      </Dialog>}
    </section>
  )
}
