import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { adminPath, api, ApiError, errorMessage } from '../../shared/api'
import type { FieldErrors } from '../../shared/api'
import { Button, Dialog, Field, focusFirstError, Notice } from '../../shared/ui'
import { argentinaToday, financialDay, inputCents, isSettlementDate, money, operatorBusinessPath, pageFrom } from './model'
import type { BalanceReport, ClubTransfer, SettlementPeriod } from './model'
import { LoadError, Pagination, useSettlementQuery } from './settlement-ui'

export function ClubBalance({ businessId, operator = false, onSessionExpired }: {
  businessId: string
  operator?: boolean
  onSessionExpired: () => void
}) {
  const [params, setParams] = useSearchParams()
  const today = argentinaToday()
  const fromParam = params.get('from') ?? ''
  const toParam = params.get('to') ?? ''
  const validPeriod = isSettlementDate(fromParam) && isSettlementDate(toParam) && fromParam <= toParam
  const period = { from: validPeriod ? fromParam : `${today.slice(0, 7)}-01`, to: validPeriod ? toParam : today }
  const base = operator ? operatorBusinessPath(businessId) : `${adminPath(businessId)}/settlements`
  const query = useSettlementQuery<BalanceReport>(`${base}${operator ? '/balance' : ''}?${new URLSearchParams({
    ...period, page: String(pageFrom(params.get('page'))),
  })}`, onSessionExpired)
  const { value, reload } = query
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (saved) document.getElementById('club-balance-title')?.focus()
  }, [saved])

  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) reload() }, 20_000)
    window.addEventListener('focus', reload)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', reload)
    }
  }, [reload])

  function changePeriod(next: SettlementPeriod) {
    setParams((current) => {
      const search = new URLSearchParams(current)
      search.set('from', next.from)
      search.set('to', next.to)
      search.delete('page')
      return search
    })
  }

  function changePage(page: number) {
    setParams((current) => {
      const search = new URLSearchParams(current)
      search.set('page', String(page))
      return search
    })
    document.getElementById('club-transfers-title')?.focus()
  }

  return <div className="settlement-stack">
    <section className="panel club-balance" aria-labelledby="club-balance-title" aria-busy={query.loading}>
      <div className="section-heading">
        <div>
          <h2 id="club-balance-title" tabIndex={-1}>Saldo actual</h2>
          <p className="club-balance-amount">{value ? money(value.balanceCents) : '—'}</p>
          <p className="muted">Los filtros de fecha se aplican al informe del período.</p>
        </div>
        {operator && <Button disabled={!value || value.balanceCents <= 0} onClick={() => {
          setSaved(false)
          setEditing(true)
        }}>Registrar transferencia o depósito</Button>}
      </div>
      {value?.balanceCents != null && value.balanceCents < 0 && <Notice tone="warning">
        Las próximas recaudaciones compensarán el saldo negativo.
      </Notice>}
      {operator && value?.refundsPending && <Notice>
        El saldo reserva los importes de las devoluciones que siguen en verificación.
      </Notice>}
    </section>
    {saved && <Notice tone="success">Registraste el giro y quedó descontado del saldo.</Notice>}
    {query.error && <LoadError error={query.error} onRetry={reload} />}
    {!value && query.loading && <Notice>Cargando recaudación y giros…</Notice>}
    <PeriodForm {...period} onSubmit={changePeriod} />
    {value && <>
      <section className="panel" aria-labelledby="club-period-title">
        <div className="section-heading">
          <div>
            <h2 id="club-period-title">Recaudación del período</h2>
            <p className="muted">{financialDay(value.from)} al {financialDay(value.to)}</p>
          </div>
        </div>
        <dl className="operation-summary settlements-summary">
          <div><dt>Recaudado online</dt><dd>{money(value.onlineCollectedCents)}</dd></div>
          {operator && value.commissionCents !== undefined && <div>
            <dt>Comisión PassEvent</dt><dd>{money(value.commissionCents)}</dd>
          </div>}
          <div><dt>Giros registrados</dt><dd>{money(value.transferredCents)}</dd></div>
        </dl>
        {!operator && <p className="muted period-hint">Efectivo cobrado en cancha {money(value.cashCollectedCents)}</p>}
      </section>
      <section className="panel" aria-labelledby="club-transfers-title" aria-busy={query.loading}>
        <h2 id="club-transfers-title" tabIndex={-1}>Transferencias y depósitos</h2>
        {value.transfers.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Giros del período">
          <table className="settlement-table club-transfers">
            <thead><tr><th scope="col">Fecha</th><th scope="col">Referencia</th><th scope="col">Importe</th></tr></thead>
            <tbody>{value.transfers.map((transfer) => <tr key={transfer.id}>
              <td>{financialDay(transfer.transferredOn)}</td>
              <td>{transfer.reference}</td>
              <td className="table-money">{money(transfer.amountCents)}</td>
            </tr>)}</tbody>
          </table>
        </div> : <Notice>No hay giros registrados en este período.</Notice>}
        <Pagination info={value} busy={query.loading} onPage={changePage} />
      </section>
    </>}
    {editing && <TransferForm path={`${base}/transfers`} balanceCents={value?.balanceCents ?? 0}
      onClose={() => setEditing(false)} onSessionExpired={onSessionExpired}
      onSaved={() => {
        setEditing(false)
        setSaved(true)
        reload()
      }} onBalanceChanged={reload} />}
  </div>
}

function PeriodForm({ from, to, onSubmit }: SettlementPeriod & { onSubmit: (value: SettlementPeriod) => void }) {
  const [draft, setDraft] = useState({ from, to })
  const [errors, setErrors] = useState<FieldErrors>({})
  useEffect(() => { setDraft({ from, to }); setErrors({}) }, [from, to])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const issues: FieldErrors = {}
    if (!isSettlementDate(draft.from)) issues.from = 'Elegí la fecha de inicio.'
    if (!isSettlementDate(draft.to) || draft.to < draft.from) issues.to = 'Elegí una fecha igual o posterior al inicio.'
    setErrors(issues)
    if (Object.keys(issues).length) focusFirstError(event.currentTarget, issues)
    else onSubmit(draft)
  }

  return <section className="panel" aria-labelledby="settlement-period-title">
    <h2 id="settlement-period-title">Fechas del informe</h2>
    <form className="settlement-period-form" noValidate onSubmit={submit}>
      <Field id="settlement-from" name="from" label="Desde" type="date" required
        value={draft.from} error={errors.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
      <Field id="settlement-to" name="to" label="Hasta" type="date" required
        value={draft.to} error={errors.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
      <Button type="submit">Ver período</Button>
    </form>
  </section>
}

function requestUuid() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function TransferForm({ path, balanceCents, onClose, onSaved, onSessionExpired, onBalanceChanged }: {
  path: string
  balanceCents: number
  onClose: () => void
  onSaved: () => void
  onSessionExpired: () => void
  onBalanceChanged: () => void
}) {
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState('')
  const [reference, setReference] = useState('')
  const [requestId] = useState(requestUuid)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<FieldErrors>({})

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const issues: FieldErrors = {}
    const amountCents = inputCents(amount)
    if (amountCents === null || amountCents <= 0) issues.amountCents = 'Ingresá un importe mayor a cero.'
    else if (amountCents > balanceCents) issues.amountCents = 'El importe supera el saldo disponible.'
    if (date && (!isSettlementDate(date) || date > argentinaToday())) issues.transferredOn = 'Usá la fecha de hoy o una anterior.'
    if (!reference.trim() || /\p{Cc}/u.test(reference)) issues.reference = 'Ingresá una referencia para identificar el giro.'
    setError('')
    setFields(issues)
    if (Object.keys(issues).length) {
      focusFirstError(form, issues)
      return
    }
    setBusy(true)
    try {
      await api<ClubTransfer>(path, { method: 'POST', body: {
        requestId, amountCents, transferredOn: date || undefined, reference: reference.trim(),
      } })
      onSaved()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else {
        setError(errorMessage(cause))
        if (cause instanceof ApiError && cause.code === 'TRANSFER_EXCEEDS_BALANCE') onBalanceChanged()
        if (cause instanceof ApiError && cause.fieldErrors) {
          setFields(cause.fieldErrors)
          requestAnimationFrame(() => focusFirstError(form, cause.fieldErrors!))
        }
      }
    } finally {
      setBusy(false)
    }
  }

  return <Dialog title="Registrar transferencia o depósito" onDismiss={() => { if (!busy) onClose() }}>
    <form noValidate className="form-stack" onSubmit={(event) => void submit(event)}>
      <p className="muted">Saldo disponible {money(Math.max(0, balanceCents))}</p>
      {error && <Notice tone="error">{error}</Notice>}
      <fieldset className="form-stack" disabled={busy}>
        <Field id="club-transfer-amount" name="amountCents" label="Importe ($)" required inputMode="decimal"
          value={amount} error={fields.amountCents} onChange={(event) => setAmount(event.target.value)} />
        <Field id="club-transfer-date" name="transferredOn" label="Fecha" type="date" max={argentinaToday()}
          hint="Si la dejás vacía, se usa la fecha de hoy." value={date} error={fields.transferredOn}
          onChange={(event) => setDate(event.target.value)} />
        <Field id="club-transfer-reference" name="reference" label="Referencia" required maxLength={160}
          value={reference} error={fields.reference} onChange={(event) => setReference(event.target.value)} />
      </fieldset>
      <div className="inline-actions">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
        <Button type="submit" busy={busy}>Guardar giro</Button>
      </div>
    </form>
  </Dialog>
}
