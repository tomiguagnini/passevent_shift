import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useBlocker } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { Business, FieldErrors, SettingsData, SettingsResource, WeeklyRule } from '../../shared/api'
import { formatPrice } from '../../shared/format'
import { Button, Dialog, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'

const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

interface ClubDraft {
  cashEnabled: boolean
  holdMinutes: string
  whatsapp: string
  customerCancelEnabled: boolean
  customerCancelValue: string
  customerCancelUnit: 'minutes' | 'hours'
}

interface DraftRule {
  key: number
  weekday: number
  start: string
  end: string
}

interface ResourceDraft {
  id: string | null
  name: string
  duration: string
  price: string
  rules: DraftRule[]
}

let nextRuleKey = 0

function settingDraft(business: Business): ClubDraft {
  const minutes = business.customerCancelMinutes ?? null
  const unit = minutes === null || minutes % 60 === 0 ? 'hours' : 'minutes'
  return {
    cashEnabled: business.cashEnabled,
    holdMinutes: String(business.holdMinutes),
    whatsapp: business.whatsapp ?? '',
    customerCancelEnabled: minutes !== null,
    customerCancelValue: minutes === null ? '2' : String(unit === 'hours' ? minutes / 60 : minutes),
    customerCancelUnit: unit,
  }
}

function minuteText(minute: number) {
  const hour = Math.floor(minute / 60) % 24
  return `${String(hour).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

function parseMinute(time: string, end = false) {
  if (!/^\d{2}:\d{2}$/.test(time)) return NaN
  const [hour, minute] = time.split(':').map(Number)
  return end && hour === 0 && minute === 0 ? 1440 : hour * 60 + minute
}

function resourceDraft(resource?: SettingsResource): ResourceDraft {
  return {
    id: resource?.id ?? null,
    name: resource?.name ?? '',
    duration: String(resource?.durationMinutes ?? 90),
    price: resource ? String(resource.priceCents / 100).replace('.', ',') : '',
    rules: resource?.rules.map((rule) => ({
      key: nextRuleKey++,
      weekday: rule.weekday,
      start: minuteText(rule.startMinute),
      end: minuteText(rule.endMinute),
    })) ?? [],
  }
}

function weeklyRules(draft: DraftRule[], duration: number): { rules: WeeklyRule[]; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const rules = draft.map((row) => ({
    key: row.key,
    weekday: row.weekday,
    startMinute: parseMinute(row.start),
    endMinute: parseMinute(row.end, true),
  })).sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute)

  for (const [index, rule] of rules.entries()) {
    const previous = rules[index - 1]
    if (!Number.isInteger(rule.startMinute)) errors[`start-${rule.key}`] = 'Elegí el horario de inicio.'
    if (!Number.isInteger(rule.endMinute)) errors[`end-${rule.key}`] = 'Elegí el horario de cierre.'
    if (rule.endMinute <= rule.startMinute) errors[`end-${rule.key}`] = 'El cierre debe ser posterior al inicio.'
    else if (rule.endMinute - rule.startMinute < duration) errors[`end-${rule.key}`] = 'La franja debe admitir un turno completo.'
    if (previous?.weekday === rule.weekday && previous.endMinute > rule.startMinute) {
      errors[`start-${rule.key}`] = 'Esta franja coincide con la anterior.'
    }
  }

  return {
    rules: rules.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
    errors,
  }
}

export function ClubSettings({ businessId, onSessionExpired }: {
  businessId: string
  onSessionExpired: () => void
}) {
  const path = adminPath(businessId)
  const [data, setData] = useState<SettingsData>()
  const [draft, setDraft] = useState<ClubDraft>()
  const [editing, setEditing] = useState<ResourceDraft>()
  const [savedResource, setSavedResource] = useState<ResourceDraft>()
  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<'club' | 'resource'>()
  const [clubError, setClubError] = useState('')
  const [resourceError, setResourceError] = useState('')
  const [clubNotice, setClubNotice] = useState('')
  const [resourceNotice, setResourceNotice] = useState('')
  const [clubFields, setClubFields] = useState<FieldErrors>({})
  const [resourceFields, setResourceFields] = useState<FieldErrors>({})
  const [queuedEdit, setQueuedEdit] = useState<{ next?: SettingsResource; close?: boolean }>()
  const editorHeading = useRef<HTMLHeadingElement>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const resourceDirty = Boolean(editing && JSON.stringify(editing) !== JSON.stringify(savedResource))
  const clubDirty = Boolean(draft && data && JSON.stringify(draft) !== JSON.stringify(settingDraft(data.business)))
  const dirty = resourceDirty || clubDirty || Boolean(busy)
  const blocker = useBlocker(dirty)

  useEffect(() => {
    if (!dirty) return
    function onUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  useEffect(() => {
    const request = new AbortController()
    setLoadError('')
    api<SettingsData>(`${path}/settings`, { signal: request.signal })
      .then((result) => {
        setData(result)
        setDraft(settingDraft(result.business))
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) onSessionExpired()
        else setLoadError(errorMessage(error))
      })
    return () => request.abort()
  }, [path, reload, onSessionExpired])

  useEffect(() => {
    if (editing) editorHeading.current?.focus()
  }, [editing?.id, Boolean(editing)])

  function showEditor(target: { next?: SettingsResource; close?: boolean }) {
    setQueuedEdit(undefined)
    setResourceError('')
    setResourceFields({})
    setResourceNotice('')
    if (target.close) {
      setEditing(undefined)
      setSavedResource(undefined)
      listHeading.current?.focus()
    } else {
      const next = resourceDraft(target.next)
      setEditing(next)
      setSavedResource(next)
    }
  }

  function changeEditor(target: { next?: SettingsResource; close?: boolean }) {
    if (resourceDirty) setQueuedEdit(target)
    else showEditor(target)
  }

  function reportFailure(error: unknown, form: HTMLFormElement, area: 'club' | 'resource') {
    if (error instanceof ApiError && error.status === 401) {
      onSessionExpired()
      return
    }
    const setError = area === 'club' ? setClubError : setResourceError
    const setFields = area === 'club' ? setClubFields : setResourceFields
    setError(errorMessage(error))
    if (error instanceof ApiError && error.fieldErrors) {
      setFields(error.fieldErrors)
      requestAnimationFrame(() => focusFirstError(form, error.fieldErrors!))
    }
  }

  async function saveClub(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || busy) return
    const form = event.currentTarget
    const holdMinutes = Number(draft.holdMinutes)
    const whatsapp = draft.whatsapp.trim()
    const cancellationValue = Number(draft.customerCancelValue)
    const cancellationUnit = draft.customerCancelUnit === 'hours' ? 60 : 1
    const customerCancelMinutes = draft.customerCancelEnabled ? cancellationValue * cancellationUnit : null
    const errors: FieldErrors = {}
    if (!Number.isInteger(holdMinutes) || holdMinutes < 1 || holdMinutes > 60) {
      errors.holdMinutes = 'Indicá entre 1 y 60 minutos.'
    }
    if (whatsapp && !/^\+[1-9]\d{7,14}$/.test(whatsapp)) errors.whatsapp = 'Usá código de país y solo dígitos. Por ejemplo, +5491123456789.'
    if (customerCancelMinutes !== null && (!/^\d+$/.test(draft.customerCancelValue)
      || !Number.isInteger(customerCancelMinutes) || customerCancelMinutes < 0 || customerCancelMinutes > 10080)) {
      errors.customerCancelMinutes = draft.customerCancelUnit === 'hours'
        ? 'Indicá entre 0 y 168 horas completas.' : 'Indicá entre 0 y 10.080 minutos completos.'
    }
    setClubError('')
    setClubNotice('')
    setClubFields(errors)
    if (Object.keys(errors).length) {
      focusFirstError(form, errors)
      return
    }
    setBusy('club')
    try {
      const result = await api<SettingsData>(`${path}/settings`, {
        method: 'PATCH',
        body: { cashEnabled: draft.cashEnabled, holdMinutes, whatsapp: whatsapp || null, customerCancelMinutes },
      })
      setData((previous) => previous && { ...previous, business: result.business })
      setDraft(settingDraft(result.business))
      setClubNotice('Guardaste los ajustes del club.')
    } catch (error) {
      reportFailure(error, form, 'club')
    } finally {
      setBusy(undefined)
    }
  }

  async function saveResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || busy) return
    const form = event.currentTarget
    const name = editing.name.trim()
    const durationMinutes = Number(editing.duration)
    const stringPrice = editing.price.trim()
    const priceCents = Math.round(Number(stringPrice.replace(',', '.')) * 100)
    const { rules, errors: ruleErrors } = weeklyRules(editing.rules, durationMinutes)
    const errors: FieldErrors = {}
    if (!name || name.length > 80) errors.name = 'Ingresá un nombre de hasta 80 caracteres.'
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 720) {
      errors.durationMinutes = 'Indicá entre 15 y 720 minutos.'
    }
    if (!/^\d+(?:[,.]\d{1,2})?$/.test(stringPrice) || priceCents > 2147483647) {
      errors.priceCents = 'Ingresá el importe en pesos con hasta dos decimales.'
    }
    Object.assign(errors, ruleErrors)
    setResourceError('')
    setResourceNotice('')
    setResourceFields(errors)
    if (Object.keys(errors).length) {
      focusFirstError(form, errors)
      return
    }
    const body = { name, durationMinutes, priceCents, rules }
    setBusy('resource')
    try {
      let id = editing.id
      if (id) {
        await api(`${path}/resources/${encodeURIComponent(id)}`, { method: 'PUT', body })
      } else {
        const result = await api<{ id: string }>(`${path}/resources`, { method: 'POST', body })
        id = result.id
      }
      const resource: SettingsResource = { ...body, id }
      setData((previous) => {
        if (!previous) return previous
        return { ...previous, resources: [...previous.resources.filter((item) => item.id !== id), resource]
          .sort((left, right) => left.name.localeCompare(right.name, 'es-AR', { numeric: true })) }
      })
      const saved = resourceDraft(resource)
      setEditing(saved)
      setSavedResource(saved)
      setResourceNotice('Guardaste la cancha y sus horarios.')
    } catch (error) {
      reportFailure(error, form, 'resource')
    } finally {
      setBusy(undefined)
    }
  }

  if (loadError) return (
    <>
      <Notice tone="error">{loadError}</Notice>
      <Button variant="secondary" onClick={() => setReload((value) => value + 1)}>Reintentar</Button>
    </>
  )
  if (!data || !draft) return <Notice>Cargando configuración…</Notice>

  return (
    <>
      <div className="settings-layout">
        <section className="panel" aria-labelledby="config-club-titulo">
          <h2 id="config-club-titulo">Ajustes del club</h2>
          <form noValidate className="form-stack" onSubmit={(event) => void saveClub(event)}>
            {clubError && <Notice tone="error">{clubError}</Notice>}
            {clubNotice && <Notice tone="success">{clubNotice}</Notice>}
            <fieldset disabled={Boolean(busy)} className="form-stack">
              <label className="checkbox-field">
                <input type="checkbox" name="cashEnabled" checked={draft.cashEnabled}
                  onChange={(event) => setDraft({ ...draft, cashEnabled: event.target.checked })} />
                Permitir pagar en efectivo en la cancha
              </label>
              <Field id="club-hold" name="holdMinutes" label="Tiempo para confirmar (minutos)" required type="number"
                min={1} max={60} step={1} value={draft.holdMinutes} error={clubFields.holdMinutes}
                onChange={(event) => setDraft({ ...draft, holdMinutes: event.target.value })} />
              <Field id="club-whatsapp" name="whatsapp" label="WhatsApp del club" type="tel"
                hint="Opcional. Usá el código de país y el número, sin espacios."
                value={draft.whatsapp} error={clubFields.whatsapp}
                onChange={(event) => setDraft({ ...draft, whatsapp: event.target.value })} />
              <div className="cancellation-settings">
                <h3>Cancelación por el jugador</h3>
                <label className="checkbox-field">
                  <input type="checkbox" name="customerCancelEnabled" checked={draft.customerCancelEnabled}
                    onChange={(event) => setDraft({ ...draft, customerCancelEnabled: event.target.checked })} />
                  Permitir que el jugador cancele su turno
                </label>
                {draft.customerCancelEnabled && (
                  <>
                    <div className="operation-fields">
                      <Field id="club-cancel-advance" name="customerCancelMinutes" label="Anticipación mínima"
                        type="number" required min={0} max={draft.customerCancelUnit === 'hours' ? 168 : 10080}
                        step={1} value={draft.customerCancelValue} error={clubFields.customerCancelMinutes}
                        onChange={(event) => setDraft({ ...draft, customerCancelValue: event.target.value })} />
                      <SelectField id="club-cancel-unit" label="Unidad" value={draft.customerCancelUnit}
                        onChange={(event) => setDraft({ ...draft, customerCancelUnit: event.target.value as ClubDraft['customerCancelUnit'] })}>
                        <option value="hours">Horas</option>
                        <option value="minutes">Minutos</option>
                      </SelectField>
                    </div>
                    <p className="muted">Con 0, el jugador puede cancelar hasta el inicio del turno.</p>
                  </>
                )}
              </div>
            </fieldset>
            <Button type="submit" busy={busy === 'club'} disabled={Boolean(busy) || !clubDirty}>Guardar ajustes</Button>
          </form>
        </section>

        <section className="panel" aria-labelledby="config-canchas-titulo">
          <div className="section-heading resource-heading">
            <h2 id="config-canchas-titulo" tabIndex={-1} ref={listHeading}>Canchas</h2>
            <Button variant="secondary" disabled={Boolean(busy)} onClick={() => changeEditor({})}>Agregar cancha</Button>
          </div>
          {data.resources.length === 0 && <Notice>Agregá una cancha para cargar sus horarios.</Notice>}
          {data.resources.length > 0 && <ul className="resource-list">
            {data.resources.map((resource) => (
              <li key={resource.id}>
                <div><strong>{resource.name}</strong><span>{resource.durationMinutes} min · {formatPrice(resource.priceCents)}</span></div>
                <Button variant="plain" disabled={Boolean(busy) || editing?.id === resource.id}
                  aria-label={`Editar ${resource.name}`} onClick={() => changeEditor({ next: resource })}>Editar</Button>
              </li>
            ))}
          </ul>}
        </section>
      </div>

      {editing && (
        <section className="panel resource-editor" aria-labelledby="resource-editor-titulo">
          <h2 id="resource-editor-titulo" ref={editorHeading} tabIndex={-1}>
            {editing.id ? 'Editar cancha' : 'Agregar cancha'}
          </h2>
          <form noValidate className="form-stack" onSubmit={(event) => void saveResource(event)}>
            {resourceError && <Notice tone="error">{resourceError}</Notice>}
            {resourceNotice && <Notice tone="success">{resourceNotice}</Notice>}
            <fieldset disabled={Boolean(busy)} className="form-stack">
              <div className="resource-fields">
                <Field id="resource-name" name="name" label="Nombre" required maxLength={80}
                  value={editing.name} error={resourceFields.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                <Field id="resource-duration" name="durationMinutes" label="Duración (minutos)" type="number" required
                  min={15} max={720} step={1} value={editing.duration} error={resourceFields.durationMinutes}
                  onChange={(event) => setEditing({ ...editing, duration: event.target.value })} />
                <Field id="resource-price" name="priceCents" label="Precio del turno ($)" inputMode="decimal" required
                  value={editing.price} error={resourceFields.priceCents}
                  onChange={(event) => setEditing({ ...editing, price: event.target.value })} />
              </div>
              <div>
                <h3>Horarios semanales</h3>
                <p className="muted">Cada franja se repite todas las semanas. Para cerrar a medianoche, elegí las 00:00 como fin.</p>
              </div>
              <div className="weekly-rules">
                {weekdays.map((day, index) => {
                  const weekday = index + 1
                  const dayRules = editing.rules.filter((rule) => rule.weekday === weekday)
                  return (
                    <fieldset className="weekday-rules" key={day}>
                      <legend>{day}</legend>
                      {dayRules.length === 0 && <p className="muted">Cerrada</p>}
                      {dayRules.map((rule) => (
                        <div className="rule-row" key={rule.key}>
                          <Field id={`start-${rule.key}`} name={`start-${rule.key}`} label="Inicio" type="time" required
                            value={rule.start} error={resourceFields[`start-${rule.key}`]}
                            onChange={(event) => setEditing({ ...editing, rules: editing.rules.map((row) =>
                              row.key === rule.key ? { ...row, start: event.target.value } : row) })} />
                          <Field id={`end-${rule.key}`} name={`end-${rule.key}`} label="Fin" type="time" required
                            value={rule.end} error={resourceFields[`end-${rule.key}`]}
                            onChange={(event) => setEditing({ ...editing, rules: editing.rules.map((row) =>
                              row.key === rule.key ? { ...row, end: event.target.value } : row) })} />
                          <Button variant="plain" aria-label={`Quitar franja del ${day.toLowerCase()} a las ${rule.start}`}
                            onClick={() => setEditing({ ...editing, rules: editing.rules.filter((row) => row.key !== rule.key) })}>
                            Quitar
                          </Button>
                        </div>
                      ))}
                      <Button variant="secondary" aria-label={`Agregar horario para el ${day.toLowerCase()}`}
                        onClick={() => setEditing({
                          ...editing,
                          rules: [...editing.rules, { key: nextRuleKey++, weekday, start: '17:00', end: '23:00' }],
                        })}>Agregar horario</Button>
                    </fieldset>
                  )
                })}
              </div>
            </fieldset>
            <div className="inline-actions">
              <Button type="submit" busy={busy === 'resource'} disabled={Boolean(busy) || !resourceDirty}>Guardar cancha</Button>
              <Button variant="plain" disabled={Boolean(busy)} onClick={() => changeEditor({ close: true })}>Cerrar edición</Button>
            </div>
          </form>
        </section>
      )}

      {(queuedEdit || blocker.state === 'blocked') && (
        <DiscardDialog saving={Boolean(busy)} onContinue={() => {
          setQueuedEdit(undefined)
          if (blocker.state === 'blocked') blocker.reset()
        }} onDiscard={() => {
          if (blocker.state === 'blocked') blocker.proceed()
          else if (queuedEdit) showEditor(queuedEdit)
        }} />
      )}
    </>
  )
}

function DiscardDialog({ onContinue, onDiscard, saving }: {
  onContinue: () => void
  onDiscard: () => void
  saving: boolean
}) {
  return (
    <Dialog title={saving ? 'Guardado en curso' : '¿Salir sin guardar?'} describedBy="descartar-texto" onDismiss={onContinue}>
      <div className="form-stack">
        <p id="descartar-texto">{saving ? 'Esperá a que termine el guardado.' : 'Vas a perder los cambios de esta edición.'}</p>
        <div className="inline-actions">
          <Button variant="secondary" data-initial-focus onClick={onContinue}>Seguir en esta página</Button>
          {!saving && <Button variant="danger" onClick={onDiscard}>Salir sin guardar</Button>}
        </div>
      </div>
    </Dialog>
  )
}
