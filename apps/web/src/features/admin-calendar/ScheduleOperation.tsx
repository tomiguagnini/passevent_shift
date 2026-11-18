import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { AgendaData, AgendaOccupation, FieldErrors, ScheduleConflict } from '../../shared/api'
import { formatDay, formatHour, formatPrice, isCalendarDate } from '../../shared/format'
import { Button, Dialog, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'

type FixedOccurrence = Extract<AgendaOccupation, { kind: 'fixed' }>

export type ScheduleAction =
  | { kind: 'manual' | 'block' | 'fixed' }
  | { kind: 'change'; action: 'edit' | 'release'; occupation: FixedOccurrence }

interface Props {
  action: ScheduleAction
  agenda: AgendaData
  businessId: string
  onClose: () => void
  onSessionExpired: () => void
  onSaved: (message: string, date: string) => void
}

interface Draft {
  resourceId: string
  date: string
  start: string
  end: string
  title: string
  name: string
  phone: string
  email: string
  scope: 'date' | 'following'
}

interface RequestBody {
  date: string
  resourceId?: string
  title?: string
  startMinute?: number
  endMinute?: number
  name?: string
  phone?: string
  email?: string
  scope?: 'date' | 'following'
  action?: 'edit' | 'release'
}

const labels = {
  manual: { title: 'Cargar reserva', submit: 'Guardar reserva', success: 'Cargaste la reserva.' },
  block: { title: 'Bloquear horario', submit: 'Bloquear horario', success: 'Bloqueaste el horario.' },
  fixed: { title: 'Crear turno fijo', submit: 'Crear turno fijo', success: 'Creaste el turno fijo semanal.' },
  edit: { title: 'Editar turno fijo', submit: 'Guardar cambio', success: 'Guardaste el cambio del turno fijo.' },
  release: { title: 'Liberar turno fijo', submit: 'Liberar turno', success: 'Liberaste el turno fijo para el período elegido.' },
}

const conflictKind = { booking: 'Reserva', block: 'Bloqueo', fixed: 'Turno fijo' } as const

function initialDraft(agenda: AgendaData, occurrence?: FixedOccurrence): Draft {
  const date = agenda.date >= agenda.today && agenda.date <= agenda.lastDate ? agenda.date : agenda.today
  return {
    resourceId: occurrence?.resourceId ?? agenda.resources[0]?.id ?? '',
    date: occurrence?.occurrenceDate ?? date,
    start: occurrence ? formatHour(occurrence.startsAt, agenda.timeZone) : '',
    end: occurrence ? formatHour(occurrence.endsAt, agenda.timeZone) : '',
    title: occurrence?.title ?? '',
    name: '',
    phone: '',
    email: '',
    scope: 'date',
  }
}

function minuteValue(value: string, end = false) {
  if (!/^\d{2}:\d{2}$/.test(value)) return NaN
  const [hour, minute] = value.split(':').map(Number)
  if (hour > 23 || minute > 59) return NaN
  return end && hour === 0 && minute === 0 ? 1440 : hour * 60 + minute
}

export function ScheduleOperation({ agenda, action, businessId, onClose, onSaved, onSessionExpired }: Props) {
  const occurrence = action.kind === 'change' ? action.occupation : undefined
  const kind = action.kind === 'change' ? action.action : action.kind
  const label = labels[kind]
  const [initial] = useState(() => initialDraft(agenda, occurrence))
  const [draft, setDraft] = useState(initial)
  const [fields, setFields] = useState<FieldErrors>({})
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([])
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<RequestBody>()
  const [busy, setBusy] = useState<'preview' | 'apply'>()
  const [discard, setDiscard] = useState(false)
  const feedback = useRef<HTMLDivElement>(null)
  const review = useRef<HTMLHeadingElement>(null)
  const discarding = useRef<HTMLHeadingElement>(null)
  const editor = useRef<HTMLFormElement>(null)
  const resource = agenda.resources.find((item) => item.id === draft.resourceId)
  const staged = preview && !discard
  const path = adminPath(businessId)
  const url = action.kind === 'change'
    ? `${path}/fixed-series/${encodeURIComponent(action.occupation.seriesId)}/changes`
    : {
    manual: `${path}/bookings`, block: `${path}/blocks`, fixed: `${path}/fixed-series`,
  }[action.kind]

  useEffect(() => { if (staged) review.current?.focus() }, [staged])
  useEffect(() => { if (discard) discarding.current?.focus() }, [discard])
  useEffect(() => { if (error || conflicts.length) feedback.current?.focus() }, [error, conflicts])

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    const fieldName = key === 'start' ? 'startMinute' : key === 'end' ? 'endMinute' : key
    setDraft((current) => ({ ...current, [key]: value }))
    setFields((current) => ({ ...current, [fieldName]: '' }))
    setError('')
    setConflicts([])
  }

  function dismiss() {
    if (busy) return
    if (discard) {
      setDiscard(false)
      return
    }
    if (JSON.stringify(draft) !== JSON.stringify(initial) || preview) setDiscard(true)
    else onClose()
  }

  function returnToEdit() {
    setPreview(undefined)
    setError('')
    requestAnimationFrame(() => {
      editor.current?.querySelector<HTMLElement>('select, input')?.focus()
    })
  }

  function bodyForDraft(): { body: RequestBody; errors: FieldErrors } {
    const errors: FieldErrors = {}
    const body: RequestBody = { date: draft.date }
    if (action.kind === 'change') {
      body.scope = draft.scope
      body.action = action.action
      if (action.action === 'release') return { body, errors }
    } else {
      if (!resource) errors.resourceId = 'Elegí una cancha.'
      if (!isCalendarDate(draft.date) || draft.date < agenda.today || draft.date > agenda.lastDate) {
        errors.date = 'Elegí una fecha dentro del período abierto.'
      }
      body.resourceId = draft.resourceId
    }

    const startMinute = minuteValue(draft.start)
    if (!Number.isInteger(startMinute)) errors.startMinute = 'Ingresá la hora de inicio.'
    body.startMinute = startMinute

    if (kind === 'manual') {
      if (Number.isInteger(startMinute) && resource && startMinute + resource.durationMinutes > 1440) {
        errors.startMinute = 'El turno debe terminar el mismo día.'
      }
      const name = draft.name.trim()
      const phone = draft.phone.trim()
      const email = draft.email.trim()
      if (name.length < 2) errors.name = 'Ingresá el nombre del titular.'
      if (!/^\+?[\d(). -]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))) {
        errors.phone = 'Ingresá entre 7 y 15 dígitos, con código de área.'
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Ingresá un email válido.'
      return { body: { ...body, name, phone, email }, errors }
    }

    const endMinute = minuteValue(draft.end, true)
    if (!Number.isInteger(endMinute)) errors.endMinute = 'Ingresá la hora de fin.'
    else if (endMinute <= startMinute) errors.endMinute = 'La hora de fin debe ser posterior al inicio.'
    const title = draft.title.trim()
    if (!title) errors.title = 'Ingresá un nombre para el horario.'
    return { body: { ...body, title, endMinute }, errors }
  }

  function handleError(error: unknown, form?: HTMLFormElement) {
    if (error instanceof ApiError && error.status === 401) {
      onSessionExpired()
      return
    }
    setError(errorMessage(error))
    if (error instanceof ApiError) {
      if (error.code === 'SCHEDULE_CONFLICT') {
        setPreview(undefined)
        setConflicts(error.details?.conflicts ?? [])
      }
      if (error.fieldErrors) {
        setPreview(undefined)
        setFields(error.fieldErrors)
        const invalid = error.fieldErrors
        requestAnimationFrame(() => {
          const target = form?.isConnected ? form : editor.current
          if (target) focusFirstError(target, invalid)
        })
      }
    }
  }

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const { body, errors } = bodyForDraft()
    setFields(errors)
    setError('')
    setConflicts([])
    if (Object.keys(errors).length) {
      focusFirstError(form, errors)
      return
    }
    setBusy('preview')
    try {
      const result = await api<{ conflicts: ScheduleConflict[] }>(`${url}?preview=true`, { method: 'POST', body })
      if (result.conflicts.length) setConflicts(result.conflicts)
      else setPreview(body)
    } catch (error) {
      handleError(error, form)
    } finally {
      setBusy(undefined)
    }
  }

  async function apply() {
    if (!preview || busy) return
    setError('')
    setBusy('apply')
    try {
      await api(url, { method: 'POST', body: preview })
      onSaved(label.success, preview.date)
    } catch (error) {
      handleError(error)
    } finally {
      setBusy(undefined)
    }
  }

  const range = kind === 'release' && occurrence
    ? `${formatHour(occurrence.startsAt, agenda.timeZone)} a ${formatHour(occurrence.endsAt, agenda.timeZone)}`
    : kind === 'manual'
      ? `${draft.start} · ${resource?.durationMinutes} min`
      : `${draft.start} a ${draft.end === '00:00' ? '24:00' : draft.end}`
  const summary = occurrence?.resourceName ?? resource?.name
  const summaryTitle = kind === 'manual' ? draft.name : draft.title

  return (
    <Dialog title={label.title} onDismiss={dismiss}>
      {discard ? (
        <div className="form-stack">
          <h3 ref={discarding} tabIndex={-1}>¿Descartar los cambios?</h3>
          <p>Se cerrará el formulario y se perderán los datos ingresados.</p>
          <div className="inline-actions">
            <Button variant="secondary" onClick={() => {
              setDiscard(false)
              if (!preview) requestAnimationFrame(() => editor.current?.querySelector<HTMLElement>('select, input')?.focus())
            }}>Seguir editando</Button>
            <Button variant="danger" onClick={onClose}>Descartar cambios</Button>
          </div>
        </div>
      ) : (
        <>
          {(error || conflicts.length > 0) && <div className="operation-feedback" ref={feedback} tabIndex={-1}>
            <Notice tone="error">{error || 'Hay horarios ocupados. Ajustá el cambio antes de guardarlo.'}</Notice>
            {conflicts.length > 0 && <ul className="conflict-list" aria-label="Conflictos de horario">
              {conflicts.map((item, index) => (
                <li key={`${item.resourceId}-${item.kind}-${item.startsAt}-${index}`}>
                  <strong>{formatDay(item.date)}</strong>
                  <span>{formatHour(item.startsAt, agenda.timeZone)} a {formatHour(item.endsAt, agenda.timeZone)}
                    {' · '}{conflictKind[item.kind]}{' · '}{agenda.resources.find((entry) => entry.id === item.resourceId)?.name ?? summary}
                  </span>
                </li>
              ))}
            </ul>}
          </div>}
          {staged ? (
            <div className="form-stack">
              <h3 ref={review} tabIndex={-1}>Revisá antes de aplicar</h3>
              <dl className="operation-summary">
                <div><dt>Cancha</dt><dd>{summary}</dd></div>
                <div><dt>Fecha</dt><dd>{formatDay(draft.date)}</dd></div>
                <div><dt>Horario</dt><dd>{range}</dd></div>
                {summaryTitle && <div><dt>{kind === 'manual' ? 'Titular' : 'Nombre'}</dt><dd>{summaryTitle}</dd></div>}
                {kind === 'manual' && resource && <div><dt>Importe de referencia</dt><dd>{formatPrice(resource.priceCents)}</dd></div>}
                {(kind === 'fixed' || (occurrence && draft.scope === 'following')) && <div><dt>Alcance</dt><dd>Esta fecha y las siguientes semanas</dd></div>}
                {occurrence && draft.scope === 'date' && <div><dt>Alcance</dt><dd>Solo esta fecha</dd></div>}
              </dl>
              <div className="inline-actions">
                <Button variant="secondary" disabled={Boolean(busy)} onClick={returnToEdit}>Volver a editar</Button>
                <Button variant={kind === 'release' ? 'danger' : 'primary'} busy={busy === 'apply'}
                  onClick={() => void apply()}>{label.submit}</Button>
              </div>
            </div>
          ) : (
            <form className="form-stack" noValidate ref={editor} onSubmit={(event) => void check(event)}>
              <fieldset className="form-stack" disabled={Boolean(busy)}>
                {occurrence ? (
                  <>
                    <p className="muted">{occurrence.resourceName} · {formatDay(occurrence.occurrenceDate)}</p>
                    <SelectField id="operation-scope" name="scope" label="Aplicar el cambio a" value={draft.scope}
                      error={fields.scope} onChange={(event) => change('scope', event.target.value as Draft['scope'])}>
                      <option value="date">Solo esta fecha</option>
                      <option value="following">Esta fecha y las siguientes</option>
                    </SelectField>
                  </>
                ) : (
                  <div className="operation-fields">
                    <SelectField id="operation-resource" name="resourceId" label="Cancha" required value={draft.resourceId}
                      error={fields.resourceId} onChange={(event) => change('resourceId', event.target.value)}>
                      {agenda.resources.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                    </SelectField>
                    <Field id="operation-date" name="date" label={kind === 'fixed' ? 'Primera fecha' : 'Fecha'} type="date" required
                      value={draft.date} min={agenda.today} max={agenda.lastDate} error={fields.date}
                      onChange={(event) => change('date', event.target.value)} />
                  </div>
                )}
                {kind !== 'release' && (
                  <div className="operation-fields">
                    <Field id="operation-start" name="startMinute" label="Hora de inicio" type="time" required
                      value={draft.start} error={fields.startMinute} onChange={(event) => change('start', event.target.value)} />
                    {kind !== 'manual' && <Field id="operation-end" name="endMinute" label="Hora de fin" type="time" required
                      value={draft.end} error={fields.endMinute} hint="Para medianoche, elegí las 00:00."
                      onChange={(event) => change('end', event.target.value)} />}
                    {kind === 'manual' && resource && <p className="operation-hint muted">
                      {resource.durationMinutes} min · {formatPrice(resource.priceCents)} por turno
                    </p>}
                  </div>
                )}
                {kind === 'manual' && (
                  <>
                    <Field id="operation-name" name="name" label="Nombre y apellido" required maxLength={100}
                      value={draft.name} error={fields.name} onChange={(event) => change('name', event.target.value)} />
                    <div className="operation-fields">
                      <Field id="operation-phone" name="phone" label="Celular" type="tel" required maxLength={40}
                        value={draft.phone} error={fields.phone} onChange={(event) => change('phone', event.target.value)} />
                      <Field id="operation-email" name="email" label="Email" type="email" required maxLength={254}
                        value={draft.email} error={fields.email} onChange={(event) => change('email', event.target.value)} />
                    </div>
                  </>
                )}
                {(kind === 'block' || kind === 'fixed' || kind === 'edit') && <Field id="operation-title" name="title"
                  label={kind === 'block' ? 'Motivo del bloqueo' : 'Nombre del turno fijo'} required
                  maxLength={kind === 'block' ? 100 : 80}
                  value={draft.title} error={fields.title} onChange={(event) => change('title', event.target.value)} />}
              </fieldset>
              <div className="inline-actions">
                <Button type="submit" busy={busy === 'preview'}>Revisar disponibilidad</Button>
                <Button variant="plain" disabled={Boolean(busy)} onClick={dismiss}>Cerrar</Button>
              </div>
            </form>
          )}
        </>
      )}
    </Dialog>
  )
}
