import { useEffect, useState } from 'react'
import { api, ApiError, errorMessage } from '../../shared/api'
import { Button, Notice } from '../../shared/ui'
import { financialDay, financialInstant, money, movementKinds } from './model'
import type { Closing, PaginationData, ServiceFee, SettlementBreakdown, SettlementLine } from './model'

export function useSettlementQuery<T>(path: string | null, onSessionExpired: () => void) {
  const [state, setState] = useState<{ path: string; value?: T; loading: boolean; error: string }>()
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!path) return
    const request = new AbortController()
    setState((current) => ({ path, value: current?.path === path ? current.value : undefined, loading: true, error: '' }))
    api<T>(path, { signal: request.signal })
      .then((value) => {
        if (!request.signal.aborted) setState({ path, value, loading: false, error: '' })
      })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onSessionExpired()
        else setState((current) => ({
          path, value: current?.path === path ? current.value : undefined, loading: false, error: errorMessage(cause),
        }))
      })
    return () => request.abort()
  }, [onSessionExpired, path, revision])

  return {
    value: state?.path === path ? state?.value : undefined,
    loading: Boolean(path && (state?.path !== path || state?.loading)),
    error: state?.path === path ? state?.error : undefined,
    reload: () => setRevision((value) => value + 1),
  }
}

export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <Notice tone="error">
      <p>{error}</p>
      <div className="inline-actions"><Button variant="secondary" onClick={onRetry}>Reintentar</Button></div>
    </Notice>
  )
}

export function Pagination({ info, busy, onPage }: {
  info: PaginationData
  busy: boolean
  onPage: (page: number) => void
}) {
  const pages = Math.ceil(info.total / info.pageSize)
  if (pages < 2) return null
  return (
    <nav className="search-pagination" aria-label="Páginas de resultados">
      <Button variant="secondary" disabled={busy || info.page <= 1} onClick={() => onPage(info.page - 1)}>Anterior</Button>
      <span>Página {info.page} de {pages}</span>
      <Button variant="secondary" disabled={busy || info.page >= pages} onClick={() => onPage(info.page + 1)}>Siguiente</Button>
    </nav>
  )
}

const closingLabels = {
  pending_transfer: { tone: 'warning', text: 'Pendiente de transferir' },
  transferred: { tone: 'success', text: 'Transferida' },
  balanced: { tone: 'muted', text: 'Compensada' },
} as const

export function ClosingStatus({ status }: { status: Closing['status'] }) {
  const label = closingLabels[status]
  return <span className={`status-pill status-${label.tone}`}>{label.text}</span>
}

const serviceRate = new Intl.NumberFormat('es-AR', { style: 'percent', maximumFractionDigits: 2 })

export function SettlementTotals({ totals, serviceFee }: { totals: SettlementBreakdown; serviceFee?: ServiceFee }) {
  return (
    <dl className="operation-summary settlements-summary">
      <div><dt>Bruto online</dt><dd>{money(totals.grossOnlineCents)}</dd></div>
      <div><dt>Devoluciones</dt><dd>{money(totals.refundsCents)}</dd></div>
      <div><dt>Contracargos</dt><dd>{money(totals.chargebacksCents)}</dd></div>
      <div><dt>Costos del proveedor</dt><dd>{money(totals.providerFeesCents)}</dd></div>
      <div><dt>Costos a cargo del club</dt><dd>{money(totals.providerFeesClubCents)}</dd></div>
      <div><dt>Comisión PassEvent</dt><dd>{money(totals.platformFeesCents)}</dd></div>
      <div><dt>Comisión sobre efectivo</dt><dd>{money(totals.cashFeesCents)}</dd></div>
      <div><dt>Saldo anterior aplicado</dt><dd>{money(totals.carryoverCents)}</dd></div>
      {serviceFee && (serviceFee.fixedCents > 0 || serviceFee.rateBps > 0) && <div>
        <dt>{serviceFee.fixedCents > 0 ? 'Costo de servicio fijo'
          : `Costo de servicio (${serviceRate.format(serviceFee.rateBps / 10_000)} del bruto online)`}</dt>
        <dd>{money(totals.serviceFeeCents)}</dd>
      </div>}
      <div><dt>Neto del club</dt><dd><strong>{money(totals.netCents)}</strong></dd></div>
    </dl>
  )
}

export function SettlementLines({ lines }: { lines: SettlementLine[] }) {
  if (!lines.length) return <p className="muted">No hay movimientos en este período.</p>
  return (
    <div className="table-scroll" role="region" aria-label="Detalle de movimientos" tabIndex={0}>
      <table className="settlement-lines">
        <thead><tr>
          <th scope="col">Reserva</th><th scope="col">Movimiento</th><th scope="col">Fecha efectiva</th>
          <th scope="col">Bruto</th><th scope="col">Costo del proveedor</th><th scope="col">Comisión</th><th scope="col">Neto</th>
        </tr></thead>
        <tbody>{lines.map((line) => (
          <tr key={line.movementId}>
            <td><strong>{line.bookingCode}</strong><small>{line.resourceName}</small><small>{financialInstant(line.startsAt)}</small></td>
            <td><strong>{movementKinds[line.kind]}</strong><small>{line.provider} · {line.reference}</small><small>{financialInstant(line.occurredAt)}</small></td>
            <td>{financialDay(line.effectiveOn)}</td>
            <td className="table-money">{money(line.grossCents)}</td>
            <td className="table-money">{money(line.providerFeeCents)}
              {line.providerFeeCents > 0 && <small>{line.providerFeeBearer === 'club' ? 'A cargo del club' : 'A cargo de PassEvent'}</small>}
            </td>
            <td className="table-money">{money(line.platformFeeCents)}</td>
            <td className="table-money"><strong>{money(line.netCents)}</strong></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}
