import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Dialog, Field, focusFirstError, Notice } from '../../shared/ui'
import { argentinaToday, financialDay, financialInstant, isSettlementDate, money } from './model'
import type { Closing, ClosingDetail } from './model'
import { ClosingStatus, LoadError, SettlementLines, SettlementTotals, useSettlementQuery } from './settlement-ui'

export function SettlementDetail({ path, operator, onClose, onTransferred, onSessionExpired }: {
  path: string
  operator: boolean
  onClose: () => void
  onTransferred: () => void
  onSessionExpired: () => void
}) {
  const query = useSettlementQuery<ClosingDetail>(path, onSessionExpired)
  const [updated, setUpdated] = useState<ClosingDetail>()
  const [transfer, setTransfer] = useState(false)
  const [busy, setBusy] = useState(false)
  const successHeading = useRef<HTMLHeadingElement>(null)
  const detail = updated ?? query.value
  const closing = detail?.closing

  function saved(result: ClosingDetail) {
    setUpdated(result)
    setTransfer(false)
    onTransferred()
    requestAnimationFrame(() => successHeading.current?.focus())
  }

  return (
    <Dialog title={transfer ? 'Registrar transferencia' : 'Detalle de liquidación'}
      onDismiss={() => { if (!busy) (transfer ? setTransfer(false) : onClose()) }}
      className={transfer ? undefined : 'settlement-dialog-wide'}>
      {query.error && <LoadError error={query.error} onRetry={query.reload} />}
      {!detail && query.loading && <Notice>Cargando liquidación…</Notice>}
      {transfer && closing ? (
        <TransferForm path={path} closing={closing} busy={busy} onBusy={setBusy} onBack={() => setTransfer(false)}
          onSaved={saved} onSessionExpired={onSessionExpired} />
      ) : detail && closing && (
        <div className="form-stack">
          <div className="section-heading settlement-detail-heading">
            <h3 ref={successHeading} tabIndex={-1}>{financialDay(closing.from)} al {financialDay(closing.to)}</h3>
            <ClosingStatus status={closing.status} />
          </div>
          {updated && <Notice tone="success">Registraste la transferencia.</Notice>}
          <dl className="operation-summary settlements-summary">
            <div><dt>Fecha de cierre</dt><dd>{financialInstant(closing.closedAt)}</dd></div>
            {closing.transferredOn && <div><dt>Fecha de transferencia</dt><dd>{financialDay(closing.transferredOn)}</dd></div>}
            {closing.transferReference && <div><dt>Referencia bancaria</dt><dd>{closing.transferReference}</dd></div>}
            {closing.transferredAmountCents != null && <div><dt>Importe transferido</dt><dd>{money(closing.transferredAmountCents)}</dd></div>}
            {closing.transferredAt && <div><dt>Fecha de registro</dt><dd>{financialInstant(closing.transferredAt)}</dd></div>}
          </dl>
          <SettlementTotals totals={detail.totals} serviceFee={closing.serviceFee} />
          <SettlementLines lines={detail.lines} />
          <div className="inline-actions">
            {operator && closing.status === 'pending_transfer' && closing.netCents > 0 &&
              <Button onClick={() => setTransfer(true)}>Registrar transferencia</Button>}
            <a className="button button-secondary" href={`/api${path}/export`} download>Descargar CSV</a>
            <Button variant="plain" onClick={onClose}>Cerrar</Button>
          </div>
        </div>
      )}
      {!detail && <div className="inline-actions"><Button variant="plain" onClick={onClose}>Cerrar</Button></div>}
    </Dialog>
  )
}

function TransferForm({ path, closing, busy, onBusy, onBack, onSaved, onSessionExpired }: {
  path: string
  closing: Closing
  busy: boolean
  onBusy: (busy: boolean) => void
  onBack: () => void
  onSaved: (result: ClosingDetail) => void
  onSessionExpired: () => void
}) {
  const [transferredOn, setTransferredOn] = useState(argentinaToday)
  const [reference, setReference] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const heading = useRef<HTMLParagraphElement>(null)
  useEffect(() => { heading.current?.focus() }, [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const cleanReference = reference.trim()
    const invalid: Record<string, string> = {}
    if (!isSettlementDate(transferredOn) || transferredOn > argentinaToday()) invalid.transferredOn = 'Ingresá una fecha válida.'
    if (!cleanReference) invalid.reference = 'Ingresá la referencia bancaria.'
    setFields(invalid)
    setError('')
    if (Object.keys(invalid).length) return focusFirstError(form, invalid)
    onBusy(true)
    try {
      onSaved(await api<ClosingDetail>(`${path}/transfer`, { method: 'POST', body: {
        transferredOn, amountCents: closing.netCents, reference: cleanReference,
      } }))
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
      else {
        setError(errorMessage(cause))
        if (cause instanceof ApiError && cause.fieldErrors) {
          const invalid = cause.fieldErrors
          setFields(invalid)
          requestAnimationFrame(() => focusFirstError(form, invalid))
        }
      }
    } finally {
      onBusy(false)
    }
  }

  return (
    <form className="form-stack" noValidate onSubmit={(event) => void save(event)}>
      <p tabIndex={-1} ref={heading}>Registrá los datos de la transferencia ya realizada.</p>
      <dl className="operation-summary"><div><dt>Importe del cierre</dt><dd>{money(closing.netCents)}</dd></div></dl>
      {error && <Notice tone="error">{error}</Notice>}
      <Field id="settlement-transfer-date" name="transferredOn" label="Fecha de transferencia" type="date" required
        value={transferredOn} max={argentinaToday()} disabled={busy} error={fields.transferredOn}
        onChange={(event) => setTransferredOn(event.target.value)} />
      <Field id="settlement-transfer-reference" name="reference" label="Referencia bancaria" required
        maxLength={160} value={reference} disabled={busy} error={fields.reference}
        onChange={(event) => setReference(event.target.value)} />
      <div className="inline-actions">
        <Button variant="secondary" disabled={busy} onClick={onBack}>Volver</Button>
        <Button type="submit" busy={busy}>Confirmar transferencia registrada</Button>
      </div>
    </form>
  )
}
