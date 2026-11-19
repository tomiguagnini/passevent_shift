import { useSearchParams } from 'react-router'
import { Notice, SelectField } from '../../shared/ui'
import { operatorPath } from './model'
import type { SettlementBusiness } from './model'
import { LoadError, useSettlementQuery } from './settlement-ui'
import { SettlementReport } from './SettlementReport'
import { ServiceFeeForm } from './ServiceFeeForm'

export function OperatorSettlements({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [params, setParams] = useSearchParams()
  const clubs = useSettlementQuery<{ businesses: SettlementBusiness[] }>(`${operatorPath}/businesses`, onSessionExpired)
  const pricing = useSettlementQuery<{ internalRateBps: number }>(`${operatorPath}/pricing`, onSessionExpired)
  const list = clubs.value?.businesses ?? []
  const selected = list.find((club) => club.id === params.get('liquidacionClub')) ?? list[0]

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
      {pricing.error && <LoadError error={pricing.error} onRetry={pricing.reload} />}
      {!pricing.value && pricing.loading && <Notice>Cargando el porcentaje general…</Notice>}
      {pricing.value && <ServiceFeeForm settings={{ scope: 'platform', rateBps: pricing.value.internalRateBps }}
        onSaved={pricing.reload} onSessionExpired={onSessionExpired} />}
      {selected && <div className="operator-toolbar">
        <SelectField id="operator-club" label="Club" value={selected.id}
          onChange={(event) => selectClub(event.target.value)}>
          {list.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}
        </SelectField>
      </div>}
      {clubs.error && <LoadError error={clubs.error} onRetry={clubs.reload} />}
      {!clubs.value && clubs.loading && <Notice>Cargando clubes…</Notice>}
      {clubs.value && !selected && <Notice>No hay clubes para liquidar.</Notice>}
      {selected && <>
        <ServiceFeeForm key={selected.id} settings={{ scope: 'club', businessId: selected.id,
          rateBps: selected.visibleRateBps, internalRateBps: pricing.value?.internalRateBps }}
          onSaved={clubs.reload} onSessionExpired={onSessionExpired} />
        <SettlementReport key={selected.id} businessId={selected.id} operator onSessionExpired={onSessionExpired} />
      </>}
    </div>
  )
}
