import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import { Button, Dialog, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'
import { argentinaToday, financialDay, financialInstant, frequencies, isSettlementDate, money, operatorBusinessPath, operatorClosingPath, pageFrom } from './model'
import type { Frequency, Report, SettlementPeriod, SettlementPreview } from './model'
import { ClosingStatus, LoadError, Pagination, SettlementLines, SettlementTotals, useSettlementQuery } from './settlement-ui'
import { SettlementDetail } from './SettlementDetail'
import { ServiceFeeForm } from './ServiceFeeForm'

interface Props {
  businessId: string
  operator?: boolean
  onSessionExpired: () => void
}

export function SettlementReport({ businessId, operator = false, onSessionExpired }: Props) {
  const [params, setParams] = useSearchParams()
  const today = argentinaToday()
  const monthStart = `${today.slice(0, 7)}-01`
  const fromParam = params.get('from') ?? ''
  const toParam = params.get('to') ?? ''
  const hasPeriod = isSettlementDate(fromParam) && isSettlementDate(toParam) && fromParam <= toParam
  const from = hasPeriod ? fromParam : monthStart
  const to = hasPeriod ? toParam : today
  const page = pageFrom(params.get('page'))
  const period = { from, to }
  const base = operator ? operatorBusinessPath(businessId) : `${adminPath(businessId)}/settlements`
  const query = useSettlementQuery<Report>(`${base}${operator ? '/report' : ''}?${new URLSearchParams({
    ...period, page: String(page),
  })}`, onSessionExpired)
  const [previewRequest, setPreviewRequest] = useState<SettlementPeriod>()
  const [closeRequest, setCloseRequest] = useState<{ preview: SettlementPreview; requestId: string }>()
  const [closingId, setClosingId] = useState<string>()
  const [success, setSuccess] = useState('')
  const [stale, setStale] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const attempt = useRef<{ preview: SettlementPreview; requestId: string }>(undefined)
  const preview = useSettlementQuery<SettlementPreview>(
    previewRequest?.from === from && previewRequest.to === to
      ? `${base}/preview?${new URLSearchParams({ ...period })}` : null, onSessionExpired,
  )

  useEffect(() => {
    if (preview.value) heading.current?.focus()
  }, [preview.value])

  function changePeriod(period: SettlementPeriod) {
    setPreviewRequest(undefined)
    setCloseRequest(undefined)
    setStale(false)
    setSuccess('')
    query.reload()
    setParams((params) => {
      const next = new URLSearchParams(params)
      next.set('from', period.from)
      next.set('to', period.to)
      next.delete('page')
      return next
    })
  }

  function changePage(page: number) {
    setParams((params) => {
      const next = new URLSearchParams(params)
      next.set('page', String(page))
      return next
    })
    requestAnimationFrame(() => document.getElementById('settlement-closings-title')?.focus())
  }

  function requestPreview() {
    setStale(false)
    setSuccess('')
    setCloseRequest(undefined)
    setPreviewRequest(period)
    preview.reload()
  }

  const value = query.value
  const detailPath = closingId && (operator ? operatorClosingPath(closingId) : `${base}/${encodeURIComponent(closingId)}`)

  return (
    <div className="settlement-stack">
      <div className="settlement-toolbars">
        <PeriodForm from={from} to={to} onSubmit={changePeriod} />
        {operator && value && <FrequencyForm key={value.frequency}
          current={value.frequency} path={base} onSessionExpired={onSessionExpired}
          onSaved={() => { setSuccess('Guardaste la frecuencia de cierre.'); query.reload() }} />}
      </div>
      {success && <Notice tone="success">{success}</Notice>}
      {query.error && <LoadError error={query.error} onRetry={query.reload} />}
      {!value && query.loading && <Notice>Cargando el informe…</Notice>}
      {value && <>
        {operator && value.serviceFee && <ServiceFeeForm current={value.serviceFee} path={base} onSessionExpired={onSessionExpired}
          onSaved={() => {
            setPreviewRequest(undefined)
            setCloseRequest(undefined)
            setStale(false)
            setSuccess('Guardaste el costo de servicio del club.')
            query.reload()
          }} />}
        <section className="panel" aria-labelledby="settlement-amounts-title">
          <div className="section-heading">
            <div><h2 id="settlement-amounts-title">Saldos del período</h2>
              <p className="muted">{financialDay(value.from)} al {financialDay(value.to)}</p>
            </div>
            {!operator && <p className="muted">Frecuencia {frequencies[value.frequency].toLowerCase()}</p>}
          </div>
          <ReportTotals totals={value.totals} />
        </section>
        {operator && <section className="panel settlement-preview" aria-labelledby="settlement-preview-title">
          <div className="section-heading">
            <h2 id="settlement-preview-title" ref={heading} tabIndex={-1}>Preparar cierre</h2>
            <Button variant="secondary" busy={preview.loading} onClick={requestPreview}>Previsualizar cierre</Button>
          </div>
          {stale && <Notice tone="warning">Cambió el saldo disponible. Volvé a previsualizar el cierre.</Notice>}
          {preview.error && <LoadError error={preview.error} onRetry={requestPreview} />}
          {preview.loading && <Notice>Calculando el cierre…</Notice>}
          {preview.value && !preview.loading && <div className="form-stack">
            <p className="muted">Período del {financialDay(preview.value.from)} al {financialDay(preview.value.to)}</p>
            <SettlementTotals totals={preview.value.totals} serviceFee={preview.value.serviceFee} />
            <SettlementLines lines={preview.value.lines} />
            {preview.value.totals.netCents < 0 && <Notice tone="warning">El saldo queda a compensar en un próximo cierre.</Notice>}
            {preview.value.lines.length > 0 && preview.value.totals.netCents >= 0 && (
              <Button onClick={() => {
                const value = preview.value
                if (!value) return
                if (attempt.current?.preview !== value) attempt.current = { preview: value, requestId: newRequestId() }
                setCloseRequest(attempt.current)
              }}>Cerrar liquidación</Button>
            )}
          </div>}
        </section>}
        <section className="panel settlement-closings" aria-labelledby="settlement-closings-title" aria-busy={query.loading}>
          <div className="section-heading">
            <h2 id="settlement-closings-title" tabIndex={-1}>Liquidaciones cerradas</h2>
            <p className="muted">{value.total === 1 ? '1 cierre' : `${value.total} cierres`}</p>
          </div>
          {value.closings.length ? (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Liquidaciones cerradas">
              <table className="settlement-table">
                <thead><tr>
                  <th scope="col">Período</th><th scope="col">Estado</th><th scope="col">Neto</th>
                  <th scope="col">Fecha de cierre</th><th scope="col">Transferencia</th><th scope="col">Acciones</th>
                </tr></thead>
                <tbody>{value.closings.map((closing) => (
                  <tr key={closing.id}>
                    <td>{financialDay(closing.from)} al {financialDay(closing.to)}</td>
                    <td><ClosingStatus status={closing.status} /></td>
                    <td className="table-money">{money(closing.netCents)}</td>
                    <td>{financialInstant(closing.closedAt)}</td>
                    <td>{closing.transferredOn ? financialDay(closing.transferredOn) : '—'}
                      {closing.transferReference && <small>{closing.transferReference}</small>}
                    </td>
                    <td><Button variant="plain" onClick={() => setClosingId(closing.id)}>Ver detalle</Button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <Notice>Todavía no hay cierres para el período elegido.</Notice>}
          <Pagination info={value} busy={query.loading} onPage={changePage} />
        </section>
      </>}
      {closeRequest && closeRequest.preview.from === from && closeRequest.preview.to === to && <CloseConfirmation
        path={base} preview={closeRequest.preview} requestId={closeRequest.requestId} onSessionExpired={onSessionExpired}
        onClose={() => setCloseRequest(undefined)}
        onStale={() => {
          setPreviewRequest(undefined)
          setCloseRequest(undefined)
          setStale(true)
          query.reload()
          requestAnimationFrame(() => heading.current?.focus())
        }}
        onSaved={(id) => {
          setCloseRequest(undefined)
          setPreviewRequest(undefined)
          setSuccess('Cerraste la liquidación.')
          setClosingId(id)
          query.reload()
        }} />}
      {detailPath && <SettlementDetail key={detailPath} path={detailPath} operator={operator}
        onClose={() => setClosingId(undefined)} onTransferred={query.reload} onSessionExpired={onSessionExpired} />}
    </div>
  )
}

function newRequestId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function PeriodForm({ from, to, onSubmit }: SettlementPeriod & { onSubmit: (value: SettlementPeriod) => void }) {
  const [draft, setDraft] = useState({ from, to })
  const [fields, setFields] = useState<Record<string, string>>({})
  useEffect(() => { setDraft({ from, to }); setFields({}) }, [from, to])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors: Record<string, string> = {}
    if (!isSettlementDate(draft.from)) errors.from = 'Elegí la fecha de inicio.'
    if (!isSettlementDate(draft.to) || draft.to < draft.from) errors.to = 'Elegí una fecha igual o posterior al inicio.'
    setFields(errors)
    if (Object.keys(errors).length) focusFirstError(event.currentTarget, errors)
    else onSubmit(draft)
  }

  return (
    <section className="panel" aria-labelledby="settlement-period-title">
      <h2 id="settlement-period-title">Período del informe</h2>
      <form className="settlement-period-form" noValidate onSubmit={submit}>
        <Field id="settlement-from" name="from" label="Desde" type="date" required value={draft.from} error={fields.from}
          onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        <Field id="settlement-to" name="to" label="Hasta" type="date" required value={draft.to} error={fields.to}
          onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
        <Button type="submit">Ver informe</Button>
      </form>
      <p className="muted period-hint">Fechas en hora argentina.</p>
    </section>
  )
}

function FrequencyForm({ current, path, onSaved, onSessionExpired }: {
  current: Frequency
  path: string
  onSaved: () => void
  onSessionExpired: () => void
}) {
  const [frequency, setFrequency] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || frequency === current) return
    setBusy(true)
    setError('')
    try {
      await api(path, { method: 'PATCH', body: { frequency } })
      onSaved()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-labelledby="settlement-frequency-title">
      <h2 id="settlement-frequency-title">Frecuencia de cierre</h2>
      <form className="settlement-frequency-form" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField id="settlement-frequency" label="Frecuencia" value={frequency} disabled={busy}
          onChange={(event) => setFrequency(event.target.value as Frequency)}>
          {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectField>
        <Button type="submit" busy={busy} disabled={frequency === current}>Guardar frecuencia</Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  )
}

function ReportTotals({ totals }: { totals: Report['totals'] }) {
  return (
    <div className="settlement-balances">
      <div>
        <h3>Pagos online</h3>
        <dl className="settlement-metrics">
          <div><dt>Pendiente de acreditación</dt><dd>{money(totals.onlinePendingCents)}</dd></div>
          <div><dt>Disponible para liquidar</dt><dd>{money(totals.availableCents)}</dd></div>
          <div><dt>Liquidado, pendiente de transferir</dt><dd>{money(totals.pendingTransferCents)}</dd></div>
          <div><dt>Transferido</dt><dd>{money(totals.transferredCents)}</dd></div>
        </dl>
        {totals.estimatedServiceFeeCents > 0 && <p className="muted period-hint">
          Al saldo disponible se le descontaron {money(totals.estimatedServiceFeeCents)} de costo de servicio estimado para este período.
        </p>}
      </div>
      <div>
        <h3>Caja del club</h3>
        <dl className="settlement-metrics cash-metrics">
          <div><dt>Efectivo cobrado</dt><dd>{money(totals.cashCollectedCents)}</dd></div>
          <div><dt>Efectivo pendiente</dt><dd>{money(totals.cashDueCents)}</dd></div>
        </dl>
      </div>
    </div>
  )
}

function CloseConfirmation({ path, preview, requestId, onClose, onSaved, onStale, onSessionExpired }: {
  path: string
  preview: SettlementPreview
  requestId: string
  onClose: () => void
  onSaved: (id: string) => void
  onStale: () => void
  onSessionExpired: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function confirm() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { from, to, previewToken } = preview
      const result = await api<{ id: string }>(`${path}/close`, {
        method: 'POST', body: { from, to, previewToken, requestId },
      })
      onSaved(result.id)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else if (cause instanceof ApiError && cause.code === 'STALE_PREVIEW') onStale()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="Cerrar liquidación" describedBy="settlement-close-text" onDismiss={() => { if (!busy) onClose() }}>
      <div className="form-stack">
        <p id="settlement-close-text">Se fija el detalle del período y sus movimientos quedan asignados a este cierre.</p>
        <dl className="operation-summary settlements-summary">
          <div><dt>Período</dt><dd>{financialDay(preview.from)} al {financialDay(preview.to)}</dd></div>
          {preview.totals.serviceFeeCents > 0 && <div><dt>Costo de servicio</dt><dd>{money(preview.totals.serviceFeeCents)}</dd></div>}
          <div><dt>Neto del club</dt><dd>{money(preview.totals.netCents)}</dd></div>
        </dl>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="inline-actions">
          <Button variant="secondary" disabled={busy} data-initial-focus onClick={onClose}>Volver</Button>
          <Button variant="danger" busy={busy} onClick={() => void confirm()}>Confirmar cierre</Button>
        </div>
      </div>
    </Dialog>
  )
}
