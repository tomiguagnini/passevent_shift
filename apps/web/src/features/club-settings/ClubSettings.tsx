import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBlocker } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { Business, BusinessProfile, FieldErrors, SettingsData, SettingsResource } from '../../shared/api'
import { formatPrice } from '../../shared/format'
import { Button, Dialog, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'
import { scheduleDraft, WeeklySchedule, weeklyRules } from './WeeklySchedule'
import type { DraftRule } from './WeeklySchedule'
import { ClubProfile } from './ClubProfile'
import { ClubBookingControls } from './ClubBookingControls'

interface ClubDraft {
  cashEnabled: boolean
  mercadoPagoEnabled: boolean
  holdMinutes: string
  whatsapp: string
  customerCancelEnabled: boolean
  customerCancelValue: string
  customerCancelUnit: 'minutes' | 'hours'
}

interface ResourceDraft {
  id: string | null
  name: string
  duration: string
  price: string
  rules: DraftRule[]
}

function isListed(data: SettingsData, resources = data.resources) {
  const { cashEnabled, mercadoPagoEnabled, bookingStatus } = data.business
  if (bookingStatus.closed || bookingStatus.clubPaused || bookingStatus.operatorPaused) return false
  return resources.some(({ durationMinutes, rules, priceCents }) =>
    (cashEnabled || (mercadoPagoEnabled && data.mercadoPagoConfigured && priceCents > 0))
      && rules.some(({ startMinute, endMinute }) => endMinute - startMinute >= durationMinutes))
}

function settingDraft(business: Business): ClubDraft {
  const minutes = business.customerCancelMinutes ?? null
  const unit = minutes === null || minutes % 60 === 0 ? 'hours' : 'minutes'
  return {
    cashEnabled: business.cashEnabled,
    mercadoPagoEnabled: business.mercadoPagoEnabled,
    holdMinutes: String(business.holdMinutes),
    whatsapp: business.whatsapp ?? '',
    customerCancelEnabled: minutes !== null,
    customerCancelValue: minutes === null ? '2' : String(unit === 'hours' ? minutes / 60 : minutes),
    customerCancelUnit: unit,
  }
}

function resourceDraft(resource?: SettingsResource): ResourceDraft {
  return {
    id: resource?.id ?? null,
    name: resource?.name ?? '',
    duration: String(resource?.durationMinutes ?? 90),
    price: resource ? String(resource.priceCents / 100).replace('.', ',') : '',
    rules: resource ? scheduleDraft(resource.rules, resource.durationMinutes) : [],
  }
}

export function ClubSettings({ businessId, section, onSessionExpired, onNameChanged }: {
  businessId: string
  section: 'courts' | 'settings'
  onSessionExpired: () => void
  onNameChanged: (name: string) => void
}) {
  const path = adminPath(businessId)
  const [data, setData] = useState<SettingsData>()
  const [draft, setDraft] = useState<ClubDraft>()
  const [editing, setEditing] = useState<ResourceDraft>()
  const [savedResource, setSavedResource] = useState<ResourceDraft>()
  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<'club' | 'resource'>()
  const [profilePending, setProfilePending] = useState({ dirty: false, busy: false })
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
  const saving = Boolean(busy) || profilePending.busy
  const dirty = resourceDirty || clubDirty || profilePending.dirty || saving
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

  function updateSchedule(rules: DraftRule[], duration: string) {
    if (!editing) return
    setEditing({ ...editing, rules, duration })
    setResourceFields((fields) => Object.fromEntries(Object.entries(fields).filter(([field]) =>
      field !== 'rules' && !field.startsWith('start-') && !field.startsWith('end-')
      && (field !== 'durationMinutes' || duration === editing.duration))))
  }

  function saveProfileResult(profile: BusinessProfile) {
    setData((previous) => previous && { ...previous, business: { ...previous.business, ...profile } })
    onNameChanged(profile.name)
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
    if (!draft || saving) return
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
        body: { cashEnabled: draft.cashEnabled, mercadoPagoEnabled: data?.mercadoPagoConfigured ? draft.mercadoPagoEnabled : undefined,
          holdMinutes, whatsapp: whatsapp || null, customerCancelMinutes },
      })
      setData((previous) => previous && { ...previous, business: result.business, mercadoPagoConfigured: result.mercadoPagoConfigured })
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
      const newlyListed = data && !isListed(data) && isListed(data, [resource])
      setResourceNotice(newlyListed
        ? 'Guardaste los horarios. Tu club ya aparece en el listado de Clubes.'
        : 'Guardaste la cancha y sus horarios.')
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
  if (!data || !draft) return <Notice>{section === 'courts' ? 'Cargando canchas…' : 'Cargando configuración…'}</Notice>
  const firstCourt = data.resources.length === 0
  const listed = isListed(data)
  const { bookingStatus } = data.business
  const inactive = bookingStatus.closed || bookingStatus.clubPaused || bookingStatus.operatorPaused

  return (
    <>
      {section === 'courts' && <section className="panel club-publication" aria-labelledby="publicacion-titulo">
        <div>
          <h2 id="publicacion-titulo">{inactive ? (bookingStatus.closed ? 'Club clausurado' : 'Reservas públicas en pausa')
            : listed ? 'Tu club está publicado' : firstCourt ? 'Cargá tu primera cancha' : 'Publicá tus horarios'}</h2>
          <p className="muted">{listed
            ? 'Tu club aparece en el listado. Los jugadores pueden elegir un horario y reservar.'
            : inactive ? 'El estado de las reservas públicas se muestra en Configuración.'
            : 'Habilitá una forma de pago y guardá al menos un horario semanal reservable para aparecer en el listado.'}</p>
        </div>
        {listed ? <Link className="button button-secondary" to={`/club/${encodeURIComponent(data.business.slug)}`}>
          Ver página pública
        </Link> : firstCourt && !editing && (
          <Button disabled={Boolean(busy)} onClick={() => changeEditor({})}>Cargar primera cancha</Button>
        )}
      </section>}
      {section === 'settings' && (
        <div className="form-stack">
          <ClubBookingControls businessId={businessId} name={data.business.name} status={bookingStatus} disabled={saving}
            onSessionExpired={onSessionExpired} onSaved={(status) => setData((current) => current && {
              ...current, business: { ...current.business, bookingStatus: status },
            })} />
          <div className="club-settings-layout">
          <ClubProfile business={data.business} disabled={Boolean(busy)} onPending={setProfilePending}
            onSaved={saveProfileResult} onSessionExpired={onSessionExpired} />
          <section className="panel club-settings-panel" aria-labelledby="config-club-titulo">
          <h2 id="config-club-titulo">Ajustes del club</h2>
          <form noValidate className="form-stack" onSubmit={(event) => void saveClub(event)}>
            {clubError && <Notice tone="error">{clubError}</Notice>}
            {clubNotice && <Notice tone="success">{clubNotice}</Notice>}
            <fieldset disabled={saving} className="form-stack">
              <label className="checkbox-field">
                <input type="checkbox" name="cashEnabled" checked={draft.cashEnabled}
                  aria-describedby="club-public-listing-hint"
                  onChange={(event) => setDraft({ ...draft, cashEnabled: event.target.checked })} />
                Permitir pagar en efectivo en la cancha
              </label>
              <label className="checkbox-field">
                <input type="checkbox" name="mercadoPagoEnabled" checked={draft.mercadoPagoEnabled && data.mercadoPagoConfigured}
                  disabled={!data.mercadoPagoConfigured} aria-describedby="club-mercado-pago-hint"
                  onChange={(event) => setDraft({ ...draft, mercadoPagoEnabled: event.target.checked })} />
                Permitir pagar online con Mercado Pago
              </label>
              <p id="club-mercado-pago-hint" className="muted">{data.mercadoPagoConfigured
                ? 'Disponible para turnos con precio. Las devoluciones se gestionan desde Buscar reservas.'
                : 'La plataforma todavía tiene que configurar Mercado Pago para habilitar esta opción.'}</p>
              <p id="club-public-listing-hint" className="muted">Para aparecer en el listado público de Clubes, habilitá
                una forma de pago y guardá al menos un horario semanal reservable.</p>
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
            <Button type="submit" busy={busy === 'club'} disabled={saving || !clubDirty}>Guardar ajustes</Button>
          </form>
          </section>
          </div>
        </div>
      )}

      {section === 'courts' && (
        <section className="panel" aria-labelledby="config-canchas-titulo">
          <div className="section-heading resource-heading">
            <h2 id="config-canchas-titulo" tabIndex={-1} ref={listHeading}>Canchas</h2>
            {!firstCourt && <Button variant="secondary" disabled={Boolean(busy)} onClick={() => changeEditor({})}>Agregar cancha</Button>}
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
      )}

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
                  onChange={(event) => updateSchedule(editing.rules, event.target.value)} />
                <Field id="resource-price" name="priceCents" label="Precio del turno ($)" inputMode="decimal" required
                  value={editing.price} error={resourceFields.priceCents}
                  onChange={(event) => setEditing({ ...editing, price: event.target.value })} />
              </div>
              <WeeklySchedule rules={editing.rules} duration={Number(editing.duration)} errors={resourceFields}
                onChange={(rules) => updateSchedule(rules, editing.duration)} />
            </fieldset>
            <div className="inline-actions">
              <Button type="submit" busy={busy === 'resource'} disabled={Boolean(busy) || !resourceDirty}>Guardar cancha</Button>
              <Button variant="plain" disabled={Boolean(busy)} onClick={() => changeEditor({ close: true })}>Cerrar edición</Button>
            </div>
          </form>
        </section>
      )}

      {(queuedEdit || blocker.state === 'blocked') && (
        <DiscardDialog saving={saving} onContinue={() => {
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
