import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Field, focusFirstError, Notice } from '../../shared/ui'
import { amountInput, inputCents, money, operatorBusinessPath, operatorPath } from './model'

type Settings = { scope: 'platform'; rateBps: number }
  | { scope: 'club'; businessId: string; rateBps: number | null; internalRateBps?: number }

const examplePriceCents = 1_000_000

export function ServiceFeeForm({ settings, onSaved, onSessionExpired }: {
  settings: Settings
  onSaved?: () => void
  onSessionExpired: () => void
}) {
  const general = settings.scope === 'platform'
  const id = general ? 'internal-service-rate' : 'visible-service-rate'
  const [savedRate, setSavedRate] = useState(settings.rateBps)
  const [rate, setRate] = useState(() => settings.rateBps === null ? '' : amountInput(settings.rateBps))
  const [busy, setBusy] = useState(false)
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const rawRate = !general && !rate.trim() ? 0 : inputCents(rate)
  const valid = rawRate !== null && rawRate >= 0 && rawRate <= 10_000
  const nextRate = !general && rawRate === 0 ? null : rawRate
  const changed = !valid || nextRate !== savedRate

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
      if (settings.scope === 'platform') {
        await api(`${operatorPath}/pricing`, { method: 'PATCH', body: { internalRateBps: nextRate } })
      } else {
        await api(operatorBusinessPath(settings.businessId), { method: 'PATCH', body: { visibleRateBps: nextRate } })
      }
      setSavedRate(nextRate)
      setRate(nextRate === null ? '' : amountInput(nextRate))
      setSaved(true)
      onSaved?.()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{general ? 'Costo de servicio general' : 'Costo de servicio del club'}</h2>
      <p className="muted service-fee-help" id={`${id}-help`}>{general
        ? 'Se descuenta del bruto de cada pago online en los clubes sin recargo visible. El cliente ve el total del turno.'
        : 'Se suma al precio del turno y figura en el detalle del pago online. Dejá el campo vacío o en 0 para usar el porcentaje general.'}</p>
      <form className="settlement-service-form" noValidate onSubmit={(event) => void submit(event)}>
        <Field id={id} name="rate" label={general ? 'Porcentaje general (%)' : 'Porcentaje visible al cliente (%)'}
          inputMode="decimal" required={general} maxLength={6} value={rate} disabled={busy} error={fieldError}
          aria-describedby={`${id}-help`}
          onChange={(event) => { setRate(event.target.value); setFieldError(''); setError(''); setSaved(false) }} />
        <Button type="submit" busy={busy} disabled={!changed}>{general ? 'Guardar porcentaje general' : 'Guardar porcentaje del club'}</Button>
      </form>
      {settings.scope === 'club' && <CheckoutExample rateBps={valid ? nextRate : savedRate}
        internalRateBps={settings.internalRateBps} />}
      {(error || saved) && <div className="service-fee-feedback">
        <Notice tone={error ? 'error' : 'success'}>{error || 'Guardaste el porcentaje.'}</Notice>
      </div>}
    </section>
  )
}

function CheckoutExample({ rateBps, internalRateBps }: { rateBps: number | null; internalRateBps?: number }) {
  const customerFee = rateBps === null ? 0 : rateBps * (examplePriceCents / 10_000)
  const internalFee = rateBps === null && internalRateBps !== undefined
    ? internalRateBps * (examplePriceCents / 10_000) : 0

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
      {internalFee > 0 && <p className="muted period-hint">Se descuentan {money(internalFee)} al club por el costo de servicio.</p>}
    </div>
  )
}
