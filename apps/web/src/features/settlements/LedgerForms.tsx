import { useEffect, useRef, useState } from 'react'
import type { FormEvent, InputHTMLAttributes } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import type { FieldErrors } from '../../shared/api'
import { Button, Dialog, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'
import { amountInput, argentinaToday, inputCents, isSettlementDate, money, movementKinds, operatorPath } from './model'
import type { LedgerDeposit, LedgerMovement, MovementKind } from './model'

type MutationProps<T> = {
  onClose: () => void
  onSaved: (result: T) => void
  onSessionExpired: () => void
}

const amountHint = 'Ingresá pesos sin separador de miles. Ejemplo: 1500,50.'

function MoneyField(props: InputHTMLAttributes<HTMLInputElement> & {
  id: string
  label: string
  error?: string
}) {
  return <Field {...props} type="text" inputMode="decimal" maxLength={20} required />
}

function readProvider(provider: string) {
  return /^[a-z0-9][a-z0-9._-]{0,47}$/i.test(provider) && provider.toLowerCase() !== 'cash'
}

const blankMovement = {
  kind: 'payment' as MovementKind, provider: '', reference: '', occurredAt: '',
  bookingCode: '', originalReference: '', grossCents: '', providerFeeCents: '0',
  providerFeeBearer: '', platformFeeCents: '0',
}

type MovementDraft = typeof blankMovement

export function MovementForm({ onClose, onSaved, onSessionExpired }: MutationProps<LedgerMovement>) {
  const [draft, setDraft] = useState(blankMovement)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<FieldErrors>({})
  const [discard, setDiscard] = useState(false)
  const cash = draft.kind === 'cash_commission'
  const adjustment = draft.kind === 'refund' || draft.kind === 'chargeback'

  function change<K extends keyof MovementDraft>(name: K, value: MovementDraft[K]) {
    setDraft((draft) => ({ ...draft, [name]: value }))
    setFields((fields) => ({ ...fields, [name]: '' }))
    setError('')
  }

  function close() {
    if (busy) return
    if (discard) setDiscard(false)
    else if (JSON.stringify(draft) !== JSON.stringify(blankMovement)) setDiscard(true)
    else onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const errors: FieldErrors = {}
    const provider = draft.provider.trim()
    const reference = draft.reference.trim()
    const occurredAt = `${draft.occurredAt}${draft.occurredAt.length === 16 ? ':00' : ''}-03:00`
    const bookingCode = draft.bookingCode.trim()
    const originalReference = draft.originalReference.trim()
    const grossCents = inputCents(draft.grossCents)
    const providerFeeCents = inputCents(draft.providerFeeCents)
    const platformFeeCents = inputCents(draft.platformFeeCents)

    if (!cash && !readProvider(provider)) errors.provider = 'Ingresá el nombre del proveedor con letras, números, puntos, guiones o guiones bajos.'
    if (!reference) errors.reference = 'Ingresá la referencia del movimiento.'
    if (!draft.occurredAt || !Number.isFinite(Date.parse(occurredAt))) errors.occurredAt = 'Ingresá la fecha y hora del movimiento.'
    if (adjustment && !originalReference) errors.originalReference = 'Ingresá la referencia del pago original.'
    if (!adjustment && !bookingCode) errors.bookingCode = 'Ingresá el código de turno.'
    if (!cash && (grossCents === null || grossCents <= 0)) errors.grossCents = 'Ingresá un importe superior a cero.'
    if (!cash && (providerFeeCents === null || providerFeeCents < 0)) errors.providerFeeCents = 'Ingresá un costo válido o 0.'
    if (!cash && !draft.providerFeeBearer) errors.providerFeeBearer = 'Indicá quién absorbe el costo.'
    if (platformFeeCents === null || platformFeeCents < 0 || (cash && platformFeeCents === 0)) {
      errors.platformFeeCents = cash ? 'Ingresá una comisión superior a cero.' : 'Ingresá una comisión válida o 0.'
    }
    setFields(errors)
    setError('')
    if (Object.keys(errors).length) return focusFirstError(form, errors)

    const common = { kind: draft.kind, reference, occurredAt, platformFeeCents }
    const body = cash ? { ...common, bookingCode } : {
      ...common, provider, grossCents, providerFeeCents, providerFeeBearer: draft.providerFeeBearer,
      ...(adjustment ? { originalReference } : { bookingCode }),
    }
    setBusy(true)
    try {
      onSaved(await api<LedgerMovement>(`${operatorPath}/movements`, { method: 'POST', body }))
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else {
        setError(errorMessage(cause))
        if (cause instanceof ApiError && cause.fieldErrors) {
          const errors = cause.fieldErrors
          setFields(errors)
          requestAnimationFrame(() => focusFirstError(form, errors))
        }
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="Registrar movimiento" onDismiss={close}>
      {discard ? <DiscardLedger onKeep={() => setDiscard(false)} onClose={onClose} /> : (
        <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
          {error && <Notice tone="error">{error}</Notice>}
          <fieldset className="form-stack" disabled={busy}>
            <SelectField id="ledger-kind" name="kind" label="Tipo de movimiento" value={draft.kind}
              onChange={(event) => change('kind', event.target.value as MovementKind)}>
              {Object.entries(movementKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </SelectField>
            <div className="operation-fields">
              {!cash && <Field id="ledger-provider" name="provider" label="Proveedor" required maxLength={48}
                value={draft.provider} error={fields.provider} onChange={(event) => change('provider', event.target.value)} />}
              <Field id="ledger-reference" name="reference" label="Referencia del movimiento" required maxLength={128}
                value={draft.reference} error={fields.reference} onChange={(event) => change('reference', event.target.value)} />
            </div>
            <div className="operation-fields">
              {adjustment ? <Field id="ledger-original" name="originalReference" label="Referencia del pago original" required maxLength={128}
                value={draft.originalReference} error={fields.originalReference} onChange={(event) => change('originalReference', event.target.value)} />
                : <Field id="ledger-code" name="bookingCode" label="Código de turno" required maxLength={128}
                  value={draft.bookingCode} error={fields.bookingCode} onChange={(event) => change('bookingCode', event.target.value)} />}
              <Field id="ledger-when" name="occurredAt" label="Fecha y hora (UTC−3)" type="datetime-local" required
                value={draft.occurredAt} error={fields.occurredAt} onChange={(event) => change('occurredAt', event.target.value)} />
            </div>
            <p className="muted">{amountHint}</p>
            {!cash && <div className="operation-fields">
              <MoneyField id="ledger-gross" name="grossCents" label="Importe bruto ($)"
                value={draft.grossCents} error={fields.grossCents} onChange={(event) => change('grossCents', event.target.value)} />
              <MoneyField id="ledger-provider-fee" name="providerFeeCents" label="Costo del proveedor ($)"
                value={draft.providerFeeCents} error={fields.providerFeeCents} onChange={(event) => change('providerFeeCents', event.target.value)} />
            </div>}
            <div className="operation-fields">
              {!cash && <SelectField id="ledger-bearer" name="providerFeeBearer" label="Costo a cargo de" required
                value={draft.providerFeeBearer} error={fields.providerFeeBearer}
                onChange={(event) => change('providerFeeBearer', event.target.value)}>
                <option value="">Elegí quién lo absorbe</option><option value="club">Club</option><option value="passevent">PassEvent</option>
              </SelectField>}
              <MoneyField id="ledger-platform-fee" name="platformFeeCents" label={cash ? 'Comisión sobre efectivo ($)' : 'Comisión PassEvent ($)'}
                value={draft.platformFeeCents} error={fields.platformFeeCents} onChange={(event) => change('platformFeeCents', event.target.value)} />
            </div>
          </fieldset>
          <div className="inline-actions">
            <Button variant="secondary" disabled={busy} onClick={close}>Cerrar</Button>
            <Button type="submit" busy={busy}>Guardar movimiento</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

function depositDraft(existing?: LedgerDeposit) {
  return {
    provider: existing?.provider ?? '', reference: existing?.reference ?? '',
    creditedOn: existing?.creditedOn ?? argentinaToday(), amountCents: existing ? amountInput(existing.amountCents) : '',
    movementReferences: existing?.movementReferences.join('\n') ?? '',
  }
}

export function DepositForm({ existing, onClose, onSaved, onSessionExpired }: MutationProps<LedgerDeposit> & {
  existing?: LedgerDeposit
}) {
  const [initial] = useState(() => depositDraft(existing))
  const [draft, setDraft] = useState(initial)
  const [review, setReview] = useState(existing)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState<FieldErrors>({})
  const [discard, setDiscard] = useState(false)

  function change(name: keyof typeof initial, value: string) {
    setDraft((draft) => ({ ...draft, [name]: value }))
    setFields((fields) => ({ ...fields, [name]: '' }))
    setError('')
  }

  function close() {
    if (busy) return
    if (discard) setDiscard(false)
    else if (JSON.stringify(draft) !== JSON.stringify(depositDraft(review))) setDiscard(true)
    else onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const errors: FieldErrors = {}
    const provider = draft.provider.trim()
    const reference = draft.reference.trim()
    const creditedOn = draft.creditedOn
    const amountCents = inputCents(draft.amountCents)
    const movementReferences = draft.movementReferences.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
    if (!readProvider(provider)) errors.provider = 'Ingresá un proveedor válido.'
    if (!reference) errors.reference = 'Ingresá la referencia del depósito.'
    if (!isSettlementDate(creditedOn)) errors.creditedOn = 'Ingresá una fecha válida.'
    if (amountCents === null) errors.amountCents = 'Ingresá el importe acreditado con hasta dos decimales.'
    if (!movementReferences.length || movementReferences.some((item) => item.length > 128)) {
      errors.movementReferences = 'Ingresá una referencia por línea, de hasta 128 caracteres cada una.'
    } else if (new Set(movementReferences).size !== movementReferences.length) {
      errors.movementReferences = 'Ingresá cada referencia una sola vez.'
    }
    setFields(errors)
    setError('')
    if (Object.keys(errors).length) return focusFirstError(form, errors)
    setBusy(true)
    try {
      const result = await api<LedgerDeposit>(`${operatorPath}/deposits`, { method: 'POST', body: {
        provider, reference, creditedOn, amountCents, movementReferences,
      } })
      setReview(result)
      setDraft(depositDraft(result))
      onSaved(result)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else {
        setError(errorMessage(cause))
        if (cause instanceof ApiError && cause.fieldErrors) {
          const errors = cause.fieldErrors
          setFields(errors)
          requestAnimationFrame(() => focusFirstError(form, errors))
        }
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={review ? 'Revisar depósito' : 'Conciliar depósito'} onDismiss={close}>
      {discard ? <DiscardLedger onKeep={() => setDiscard(false)} onClose={onClose} /> : (
        <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
          {error && <Notice tone="error">{error}</Notice>}
          {review && <DepositIssues deposit={review} />}
          <fieldset className="form-stack" disabled={busy}>
            <div className="operation-fields">
              <Field id="deposit-provider" name="provider" label="Proveedor" required readOnly={Boolean(review)} maxLength={48}
                value={draft.provider} error={fields.provider} onChange={(event) => change('provider', event.target.value)} />
              <Field id="deposit-reference" name="reference" label="Referencia del depósito" required readOnly={Boolean(review)} maxLength={128}
                value={draft.reference} error={fields.reference} onChange={(event) => change('reference', event.target.value)} />
            </div>
            <div className="operation-fields">
              <Field id="deposit-date" name="creditedOn" label="Fecha de acreditación" type="date" required
                value={draft.creditedOn} error={fields.creditedOn} onChange={(event) => change('creditedOn', event.target.value)} />
              <MoneyField id="deposit-amount" name="amountCents" label="Importe acreditado ($)"
                value={draft.amountCents} error={fields.amountCents} onChange={(event) => change('amountCents', event.target.value)} />
            </div>
            <p className="muted">{amountHint}</p>
            <div className="field">
              <label htmlFor="deposit-movements">Referencias de movimientos</label>
              <textarea id="deposit-movements" name="movementReferences" className="resize-none" rows={5} required
                value={draft.movementReferences} onChange={(event) => change('movementReferences', event.target.value)}
                aria-invalid={fields.movementReferences ? true : undefined} aria-describedby="deposit-movements-help" />
              <p id="deposit-movements-help" className={fields.movementReferences ? 'field-error' : 'muted'}>
                {fields.movementReferences || 'Ingresá una referencia del proveedor por línea.'}
              </p>
            </div>
          </fieldset>
          <div className="inline-actions">
            <Button variant="secondary" disabled={busy} onClick={close}>Cerrar</Button>
            <Button type="submit" busy={busy}>Conciliar depósito</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

export function DepositIssues({ deposit }: { deposit: LedgerDeposit }) {
  if (deposit.status !== 'review') return null
  const difference = BigInt(deposit.amountCents) - BigInt(deposit.computedCents)
  return (
    <Notice tone="warning">
      <strong>Depósito en revisión</strong>
      <p>Acreditado {money(deposit.amountCents)} · Suma de movimientos {money(deposit.computedCents)}</p>
      {difference !== 0n && <p>Diferencia {money(difference)}</p>}
      {deposit.missingReferences.length > 0 && <p>Referencias sin identificar: {deposit.missingReferences.join(', ')}</p>}
      {deposit.conflictingReferences.length > 0 && <p>Referencias ya conciliadas: {deposit.conflictingReferences.join(', ')}</p>}
    </Notice>
  )
}

function DiscardLedger({ onClose, onKeep }: { onClose: () => void; onKeep: () => void }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])
  return (
    <div className="form-stack">
      <h3 ref={title} tabIndex={-1}>¿Descartar cambios?</h3>
      <div className="inline-actions">
        <Button variant="secondary" onClick={onKeep}>Seguir editando</Button>
        <Button variant="danger" onClick={onClose}>Descartar cambios</Button>
      </div>
    </div>
  )
}
