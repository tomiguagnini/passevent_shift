import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button, Notice, SelectField } from '../../shared/ui'
import { financialDay, financialInstant, money, movementKinds, operatorPath, pageFrom } from './model'
import type { LedgerDeposit, LedgerMovement, PaginationData } from './model'
import { LoadError, Pagination, useSettlementQuery } from './settlement-ui'
import { DepositForm, MovementForm } from './LedgerForms'

type Editor = { kind: 'movement' } | { kind: 'deposit'; existing?: LedgerDeposit }

export function SettlementLedger({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [params, setParams] = useSearchParams()
  const [editor, setEditor] = useState<Editor>()
  const [message, setMessage] = useState<{ text: string; tone: 'warning' | 'success' }>()
  const movementPage = pageFrom(params.get('movementsPage'))
  const depositPage = pageFrom(params.get('depositsPage'))
  const rawState = params.get('movementsState')
  const state = rawState === 'pending' || rawState === 'reconciled' ? rawState : ''
  const movementParams = new URLSearchParams({ page: String(movementPage) })
  if (state) movementParams.set('state', state)
  const movements = useSettlementQuery<{ movements: LedgerMovement[] } & PaginationData>(
    `${operatorPath}/movements?${movementParams}`, onSessionExpired)
  const deposits = useSettlementQuery<{ deposits: LedgerDeposit[] } & PaginationData>(
    `${operatorPath}/deposits?page=${depositPage}`, onSessionExpired)

  function showPage(key: 'movementsPage' | 'depositsPage', value: number) {
    setParams((params) => {
      const next = new URLSearchParams(params)
      next.set(key, String(value))
      return next
    })
    requestAnimationFrame(() => document.getElementById(key === 'movementsPage' ? 'ledger-movements-title' : 'ledger-deposits-title')?.focus())
  }

  const movementLastPage = movements.value && Math.max(1, Math.ceil(movements.value.total / movements.value.pageSize))
  const depositLastPage = deposits.value && Math.max(1, Math.ceil(deposits.value.total / deposits.value.pageSize))
  useEffect(() => {
    if ((movementLastPage && movementPage > movementLastPage) || (depositLastPage && depositPage > depositLastPage)) {
      setParams((params) => {
        const next = new URLSearchParams(params)
        if (movementLastPage && movementLastPage < movementPage) next.set('movementsPage', String(movementLastPage))
        if (depositLastPage && depositLastPage < depositPage) next.set('depositsPage', String(depositLastPage))
        return next
      }, { replace: true })
    }
  }, [depositLastPage, depositPage, movementLastPage, movementPage, setParams])

  function changeState(value: string) {
    setParams((params) => {
      const next = new URLSearchParams(params)
      if (value) next.set('movementsState', value)
      else next.delete('movementsState')
      next.delete('movementsPage')
      return next
    })
  }

  function open(editor: Editor) {
    setMessage(undefined)
    setEditor(editor)
  }

  return (
    <div className="settlement-stack">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <section className="panel" aria-labelledby="ledger-movements-title" aria-busy={movements.loading}>
        <div className="section-heading">
          <h2 id="ledger-movements-title" tabIndex={-1}>Movimientos</h2>
          <div className="ledger-toolbar">
            <SelectField id="ledger-state" label="Conciliación" value={state}
              onChange={(event) => changeState(event.target.value)}>
              <option value="">Todos</option><option value="pending">Pendientes</option>
              <option value="reconciled">Conciliados</option>
            </SelectField>
            <Button onClick={() => open({ kind: 'movement' })}>Registrar movimiento</Button>
          </div>
        </div>
        {movements.error && <LoadError error={movements.error} onRetry={movements.reload} />}
        {!movements.value && movements.loading && <Notice>Cargando movimientos…</Notice>}
        {movements.value && <>
          {movements.value.movements.length > 0 ? <MovementRows movements={movements.value.movements} />
            : <Notice>No hay movimientos para el filtro elegido.</Notice>}
          <Pagination info={movements.value} busy={movements.loading} onPage={(value) => showPage('movementsPage', value)} />
        </>}
      </section>
      <section className="panel" aria-labelledby="ledger-deposits-title" aria-busy={deposits.loading}>
        <div className="section-heading">
          <h2 id="ledger-deposits-title" tabIndex={-1}>Depósitos</h2>
          <Button onClick={() => open({ kind: 'deposit' })}>Conciliar depósito</Button>
        </div>
        {deposits.error && <LoadError error={deposits.error} onRetry={deposits.reload} />}
        {!deposits.value && deposits.loading && <Notice>Cargando depósitos…</Notice>}
        {deposits.value && <>
          {deposits.value.deposits.length > 0 ? <DepositRows deposits={deposits.value.deposits}
            onReview={(existing) => open({ kind: 'deposit', existing })} />
            : <Notice>Todavía no hay depósitos registrados.</Notice>}
          <Pagination info={deposits.value} busy={deposits.loading} onPage={(value) => showPage('depositsPage', value)} />
        </>}
      </section>
      {editor?.kind === 'movement' && <MovementForm onClose={() => setEditor(undefined)} onSessionExpired={onSessionExpired}
        onSaved={(result) => {
          setEditor(undefined)
          movements.reload()
          setMessage({ text: `Registraste el movimiento ${result.reference}.`, tone: 'success' })
          requestAnimationFrame(() => document.getElementById('ledger-movements-title')?.focus({ preventScroll: true }))
        }} />}
      {editor?.kind === 'deposit' && <DepositForm existing={editor.existing} onClose={() => setEditor(undefined)}
        onSessionExpired={onSessionExpired} onSaved={(result) => {
          movements.reload()
          deposits.reload()
          if (result.status === 'reconciled') {
            setEditor(undefined)
            setMessage({ text: `Conciliaste el depósito ${result.reference}.`, tone: 'success' })
            requestAnimationFrame(() => document.getElementById('ledger-deposits-title')?.focus({ preventScroll: true }))
          } else setMessage({ text: `El depósito ${result.reference} quedó en revisión.`, tone: 'warning' })
        }} />}
    </div>
  )
}

function MovementRows({ movements }: { movements: LedgerMovement[] }) {
  return (
    <div className="table-scroll" role="region" aria-label="Movimientos registrados" tabIndex={0}>
      <table className="settlement-table">
        <thead><tr>
          <th scope="col">Movimiento</th><th scope="col">Club</th><th scope="col">Fecha</th>
          <th scope="col">Bruto</th><th scope="col">Neto bancario</th><th scope="col">Neto del club</th><th scope="col">Estado</th>
        </tr></thead>
        <tbody>{movements.map((movement) => (
          <tr key={movement.id}>
            <td><strong>{movementKinds[movement.kind]}</strong><small>{movement.provider} · {movement.reference}</small></td>
            <td>{movement.businessName}<small>{movement.bookingCode}</small></td>
            <td>{financialInstant(movement.occurredAt)}</td>
            <td className="table-money">{money(movement.grossCents)}</td>
            <td className="table-money">{money(movement.bankNetCents)}</td>
            <td className="table-money">{money(movement.clubNetCents)}</td>
            <td>{movement.kind === 'cash_commission' ? <span className="status-pill status-muted">Caja del club</span>
              : movement.depositId ? <span className="status-pill status-success">Conciliado</span>
                : <span className="status-pill status-warning">Pendiente de conciliación</span>}
            </td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function DepositRows({ deposits, onReview }: { deposits: LedgerDeposit[]; onReview: (deposit: LedgerDeposit) => void }) {
  return (
    <div className="table-scroll" role="region" aria-label="Depósitos registrados" tabIndex={0}>
      <table className="settlement-table">
        <thead><tr>
          <th scope="col">Depósito</th><th scope="col">Acreditación</th><th scope="col">Importe acreditado</th>
          <th scope="col">Suma de movimientos</th><th scope="col">Estado</th><th scope="col">Acciones</th>
        </tr></thead>
        <tbody>{deposits.map((deposit) => (
          <tr key={deposit.id}>
            <td><strong>{deposit.reference}</strong><small>{deposit.provider}</small></td>
            <td>{financialDay(deposit.creditedOn)}</td>
            <td className="table-money">{money(deposit.amountCents)}</td>
            <td className="table-money">{money(deposit.computedCents)}</td>
            <td>{deposit.status === 'review' ? <span className="status-pill status-warning">En revisión</span>
              : <span className="status-pill status-success">Conciliado</span>}</td>
            <td>{deposit.status === 'review' && <Button variant="secondary" onClick={() => onReview(deposit)}>Revisar depósito</Button>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}
