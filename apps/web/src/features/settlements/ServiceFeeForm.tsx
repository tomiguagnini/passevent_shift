import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Field, focusFirstError, Notice, SelectField } from '../../shared/ui'
import { amountInput, inputCents, money, operatorBusinessPath } from './model'
import type { ServiceFee, SettlementBusiness } from './model'

type FeeDraft = { mode: ServiceFee['mode']; rate: string }

const examplePriceCents = 1_000_000

export function ServiceFeeForm({ businessId, serviceFee, onSaved, onSessionExpired }: {
  businessId: string
  serviceFee: ServiceFee
  onSaved: () => void
  onSessionExpired: () => void
}) {
  const [saved, setSaved] = useState<ServiceFee>()
  const [draft, setDraft] = useState<FeeDraft>()
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState('')
  const current = saved ?? serviceFee
  const { mode, rate } = draft ?? { mode: current.mode, rate: amountInput(current.rateBps) }
  const rateBps = inputCents(rate)
  const valid = rateBps !== null && rateBps >= 0 && rateBps <= 10_000
  const changed = mode !== current.mode || rateBps !== current.rateBps

  function change(nextDraft: FeeDraft) {
    setDraft(nextDraft)
    setFieldError('')
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    if (!valid) {
      const message = 'Ingresá un porcentaje entre 0 y 100, con hasta dos decimales.'
      setFieldError(message)
      focusFirstError(event.currentTarget, { rate: message })
      return
    }

    setBusy(true)
    setError('')
    try {
      const updated = await api<SettlementBusiness>(operatorBusinessPath(businessId), {
        method: 'PATCH', body: { serviceFee: { mode, rateBps } },
      })
      setSaved(updated.serviceFee)
      setDraft(undefined)
      onSaved()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-labelledby="club-service-fee-title">
      <h2 id="club-service-fee-title">Costo de servicio del club</h2>
      <p className="muted service-fee-help" id="club-service-fee-help">{mode === 'visible'
        ? 'Se suma al precio del turno y aparece en el detalle del pago online.'
        : 'Se descuenta del bruto online del club. El cliente ve el total del turno.'}</p>
      <form className="settlement-service-form" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField id="club-service-fee-mode" label="Modalidad" value={mode} disabled={busy}
          onChange={(event) => change({ mode: event.target.value === 'visible' ? 'visible' : 'internal', rate })}>
          <option value="visible">Recargo al cliente</option>
          <option value="internal">Descuento interno al club</option>
        </SelectField>
        <Field id="club-service-fee-rate" name="rate" label="Porcentaje (%)" inputMode="decimal" required
          maxLength={6} value={rate} disabled={busy} error={fieldError} aria-describedby="club-service-fee-help"
          onChange={(event) => change({ mode, rate: event.target.value })} />
        <Button type="submit" busy={busy} disabled={!changed}>Guardar costo de servicio</Button>
      </form>
      <CheckoutExample serviceFee={valid ? { mode, rateBps } : current} />
      {(error || (saved && !draft)) && <div className="service-fee-feedback">
        <Notice tone={error ? 'error' : 'success'}>{error || 'Guardaste el costo de servicio del club.'}</Notice>
      </div>}
    </section>
  )
}

function CheckoutExample({ serviceFee: { mode, rateBps } }: { serviceFee: ServiceFee }) {
  const fee = rateBps * (examplePriceCents / 10_000)
  const customerFee = mode === 'visible' ? fee : 0

  return (
    <div className="service-fee-example">
      <h3>Ejemplo de pago online para un turno de {money(examplePriceCents)}</h3>
      <dl className="operation-summary settlements-summary" aria-label="Detalle que ve el cliente">
        {customerFee > 0 && <>
          <div><dt>Turno</dt><dd>{money(examplePriceCents)}</dd></div>
          <div><dt>Costo de servicio</dt><dd>{money(customerFee)}</dd></div>
        </>}
        <div><dt>Total a pagar</dt><dd><strong>{money(examplePriceCents + customerFee)}</strong></dd></div>
      </dl>
      {mode === 'internal' && fee > 0 && <p className="muted period-hint">Se descuentan {money(fee)} al club por el costo de servicio.</p>}
    </div>
  )
}
