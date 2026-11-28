import { useEffect } from 'react'
import { Link } from 'react-router'
import { financialDay, money, operatorPath } from './model'
import type { SettlementPeriod } from './model'
import { LoadError, useSettlementQuery } from './settlement-ui'

interface Overview extends SettlementPeriod {
  transferableCents: string
  monthOnlineCents: string
  monthCashCents: string
  monthCommissionCents: string
  totalCommissionCents: string
  monthBookings: string
  totalBookings: string
}

const count = new Intl.NumberFormat('es-AR')

export function OperatorOverview({ settlementsTo, onSessionExpired }: { settlementsTo: string; onSessionExpired: () => void }) {
  const { value, loading, error, reload } = useSettlementQuery<Overview>(`${operatorPath}/overview`, onSessionExpired)

  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  const collected = value ? money(BigInt(value.monthOnlineCents) + BigInt(value.monthCashCents)) : '—'

  return (
    <div className="settlement-stack">
      {error && <LoadError error={error} onRetry={reload} />}
      {loading && !value && <p className="sr-only" role="status">Cargando el resumen del operador…</p>}
      <section className="panel club-balance operator-overview-balance" aria-labelledby="operator-balance-title" aria-busy={loading}>
        <div>
          <h2 id="operator-balance-title">Saldo total a transferir</h2>
          <p className="club-balance-amount">{value ? money(BigInt(value.transferableCents)) : '—'}</p>
          <p className="muted">Suma de los saldos disponibles de todos los clubes.</p>
        </div>
        <Link className="button button-secondary" to={settlementsTo}>Ver liquidaciones por club</Link>
      </section>
      <section aria-labelledby="operator-month-title" aria-busy={loading}>
        <div className="section-heading">
          <h2 id="operator-month-title">Actividad del mes</h2>
          <p className="muted">{value ? `${financialDay(value.from)} al ${financialDay(value.to)}` : loading ? 'Cargando período…' : ''}</p>
        </div>
        <dl className="operator-overview-metrics">
          <div className="panel operator-overview-metric">
            <dt>Recaudación del mes</dt>
            <dd>
              <p className="operator-metric-value">{collected}</p>
              {value && <>
                <p className="muted">Online {money(BigInt(value.monthOnlineCents))}</p>
                <p className="muted">Efectivo registrado {money(BigInt(value.monthCashCents))}</p>
              </>}
            </dd>
          </div>
          <div className="panel operator-overview-metric">
            <dt>Comisiones del mes</dt>
            <dd>
              <p className="operator-metric-value">{value ? money(BigInt(value.monthCommissionCents)) : '—'}</p>
              {value && <p className="muted">{money(BigInt(value.totalCommissionCents))} acumulados</p>}
            </dd>
          </div>
          <div className="panel operator-overview-metric">
            <dt>Reservas confirmadas del mes</dt>
            <dd>
              <p className="operator-metric-value">{value ? count.format(BigInt(value.monthBookings)) : '—'}</p>
              {value && <p className="muted">{count.format(BigInt(value.totalBookings))} en total</p>}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  )
}
