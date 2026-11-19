import { useSearchParams } from 'react-router'
import { Button, Notice, SelectField } from '../../shared/ui'
import { operatorPath } from './model'
import type { SettlementBusiness } from './model'
import { LoadError, useSettlementQuery } from './settlement-ui'
import { SettlementLedger } from './SettlementLedger'
import { SettlementReport } from './SettlementReport'

export function OperatorSettlements({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [params, setParams] = useSearchParams()
  const ledger = params.get('seccion') === 'conciliacion'
  const clubs = useSettlementQuery<{ businesses: SettlementBusiness[] }>(
    ledger ? null : `${operatorPath}/businesses`, onSessionExpired)
  const list = clubs.value?.businesses ?? []
  const selected = list.find((club) => club.id === params.get('liquidacionClub')) ?? list[0]

  function showLedger(show: boolean) {
    setParams((params) => {
      const next = new URLSearchParams(params)
      if (show) next.set('seccion', 'conciliacion')
      else next.delete('seccion')
      return next
    })
  }

  function selectClub(id: string) {
    setParams((params) => {
      const next = new URLSearchParams(params)
      next.set('liquidacionClub', id)
      next.delete('page')
      return next
    })
  }

  return (
    <div className="settlement-stack">
      <div className="operator-toolbar">
        <div className="inline-actions" role="group" aria-label="Sección de operador">
          <Button variant={ledger ? 'secondary' : 'primary'} aria-pressed={!ledger}
            onClick={() => showLedger(false)}>Liquidaciones por club</Button>
          <Button variant={ledger ? 'primary' : 'secondary'} aria-pressed={ledger}
            onClick={() => showLedger(true)}>Conciliación</Button>
        </div>
        {!ledger && selected && <SelectField id="operator-club" label="Club" value={selected.id}
          onChange={(event) => selectClub(event.target.value)}>
          {list.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}
        </SelectField>}
      </div>
      {ledger ? <SettlementLedger onSessionExpired={onSessionExpired} /> : <>
        {clubs.error && <LoadError error={clubs.error} onRetry={clubs.reload} />}
        {!clubs.value && clubs.loading && <Notice>Cargando clubes…</Notice>}
        {clubs.value && !selected && <Notice>No hay clubes para liquidar.</Notice>}
        {selected && <SettlementReport key={selected.id} businessId={selected.id} operator onSessionExpired={onSessionExpired} />}
      </>}
    </div>
  )
}
