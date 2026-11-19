import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Field, focusFirstError, Notice } from '../../shared/ui'
import { amountInput, inputCents, type ServiceFee } from './model'

export function ServiceFeeForm({ current, path, onSaved, onSessionExpired }: {
  current: ServiceFee
  path: string
  onSaved: () => void
  onSessionExpired: () => void
}) {
  const [fixed, setFixed] = useState(() => amountInput(current.fixedCents))
  const [rate, setRate] = useState(() => amountInput(current.rateBps))
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const fixedCents = inputCents(fixed)
  const usesRate = fixedCents === 0
  const rateBps = usesRate ? inputCents(rate) : 0
  const changed = fixedCents !== current.fixedCents || rateBps !== current.rateBps

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    const form = event.currentTarget
    const invalid: Record<string, string> = {}
    if (fixedCents === null || fixedCents < 0) invalid.fixedCents = 'Ingresá un importe de $0 o más, con hasta dos decimales.'
    if (rateBps === null || rateBps < 0 || rateBps > 10_000) invalid.rateBps = 'Ingresá un porcentaje entre 0 y 100, con hasta dos decimales.'
    setFields(invalid)
    setError('')
    if (Object.keys(invalid).length || fixedCents === null || rateBps === null) {
      focusFirstError(form, invalid)
      return
    }

    setBusy(true)
    try {
      const { serviceFee } = await api<{ serviceFee: ServiceFee }>(path, {
        method: 'PATCH', body: { serviceFee: { fixedCents, rateBps } },
      })
      setFixed(amountInput(serviceFee.fixedCents))
      setRate(amountInput(serviceFee.rateBps))
      onSaved()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-labelledby="settlement-service-title">
      <h2 id="settlement-service-title">Costo de servicio</h2>
      <p className="muted service-fee-help">Con un costo fijo de $0, se usa el porcentaje sobre el bruto online.</p>
      <form className="settlement-service-form" noValidate onSubmit={(event) => void submit(event)}>
        <Field id="service-fee-fixed" name="fixedCents" label="Costo fijo por liquidación ($)" inputMode="decimal"
          required maxLength={20} value={fixed} disabled={busy} error={fields.fixedCents}
          onChange={(event) => { setFixed(event.target.value); setFields({}) }} />
        {usesRate && <Field id="service-fee-rate" name="rateBps" label="Porcentaje del bruto online (%)"
          inputMode="decimal" required maxLength={6} value={rate} disabled={busy} error={fields.rateBps}
          onChange={(event) => { setRate(event.target.value); setFields({}) }} />}
        <Button type="submit" busy={busy} disabled={!changed}>Guardar costo de servicio</Button>
      </form>
      {error && <div className="service-fee-feedback"><Notice tone="error">{error}</Notice></div>}
    </section>
  )
}
