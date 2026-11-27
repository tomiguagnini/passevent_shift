import type { FieldErrors, WeeklyRule } from '../../shared/api'
import { Button, Field } from '../../shared/ui'

const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const midnight = 24 * 60
const firstStart = 9 * 60
let nextRuleKey = 0

export interface DraftRule {
  key: number
  weekday: number
  start: string
  end: string | null
}

function minuteText(minute: number) {
  const hour = Math.floor(minute / 60) % 24
  return `${String(hour).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

function parseMinute(time: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

function ruleEnd(rule: DraftRule, duration: number) {
  if (rule.end === null) return validDuration(duration) ? parseMinute(rule.start) + duration : NaN
  return rule.end === '00:00' ? midnight : parseMinute(rule.end)
}

function validDuration(duration: number) {
  return Number.isInteger(duration) && duration >= 15 && duration <= 720
}

export function scheduleDraft(rules: WeeklyRule[], duration: number): DraftRule[] {
  return rules.map(({ weekday, startMinute, endMinute }) => ({
    key: nextRuleKey++,
    weekday,
    start: minuteText(startMinute),
    end: endMinute - startMinute === duration ? null : minuteText(endMinute),
  }))
}

export function weeklyRules(draft: DraftRule[], duration: number): { rules: WeeklyRule[]; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const rules = draft.map((row) => {
    const startMinute = parseMinute(row.start)
    const endMinute = ruleEnd(row, duration)
    if (!Number.isInteger(startMinute)) errors[`start-${row.key}`] = 'Elegí el horario de inicio.'
    if (row.end === null) {
      if (endMinute > midnight) {
        errors[`start-${row.key}`] = 'Elegí un inicio que permita terminar a más tardar a medianoche.'
      }
    } else if (!Number.isInteger(endMinute)) {
      errors[`end-${row.key}`] = 'Elegí el horario de cierre.'
    } else if (endMinute <= startMinute) {
      errors[`end-${row.key}`] = 'El cierre debe ser posterior al inicio.'
    } else if (endMinute - startMinute < duration) {
      errors[`end-${row.key}`] = 'La franja debe admitir un turno completo.'
    }
    return { key: row.key, weekday: row.weekday, startMinute, endMinute }
  }).sort((a, b) => a.weekday - b.weekday || (a.startMinute || 0) - (b.startMinute || 0))

  let weekday = 0
  let occupiedUntil = 0
  for (const rule of rules) {
    if (weekday !== rule.weekday) {
      weekday = rule.weekday
      occupiedUntil = 0
    }
    if (!Number.isInteger(rule.startMinute) || !Number.isInteger(rule.endMinute) || rule.endMinute > midnight) continue
    if (rule.startMinute < occupiedUntil) errors[`start-${rule.key}`] = 'Este horario se superpone con otro del mismo día.'
    occupiedUntil = Math.max(occupiedUntil, rule.endMinute)
  }

  return {
    rules: rules.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
    errors,
  }
}

export function WeeklySchedule({ rules, duration, errors, onChange }: {
  rules: DraftRule[]
  duration: number
  errors: FieldErrors
  onChange: (rules: DraftRule[]) => void
}) {
  function addRule(weekday: number, dayRules: DraftRule[]) {
    const next = dayRules.length ? Math.max(...dayRules.map((rule) => ruleEnd(rule, duration))) : firstStart
    const canSuggest = Number.isInteger(next) && next < midnight && (!validDuration(duration) || next + duration <= midnight)
    const key = nextRuleKey++
    onChange([...rules, { key, weekday, start: canSuggest ? minuteText(next) : '', end: null }])
    requestAnimationFrame(() => document.getElementById(`start-${key}`)?.focus())
  }

  function updateRule(rule: DraftRule) {
    onChange(rules.map((row) => row.key === rule.key ? rule : row))
  }

  return (
    <>
      <div>
        <h3>Horarios semanales</h3>
        <p className="muted">Elegí el inicio y el fin se calcula con la duración del turno. El próximo horario arranca
          donde termina el último de ese día. Podés editar el fin para abrir una franja de varios turnos.</p>
      </div>
      <div className="weekly-rules">
        {weekdays.map((day, index) => {
          const weekday = index + 1
          const dayRules = rules.filter((rule) => rule.weekday === weekday)
          return (
            <fieldset className="weekday-rules" key={day}>
              <legend>{day}</legend>
              {dayRules.length === 0 && <p className="muted">Cerrada</p>}
              {dayRules.map((rule) => {
                const end = ruleEnd(rule, duration)
                const autoEnd = validDuration(duration) && Number.isInteger(end) && end <= midnight ? minuteText(end) : ''
                return (
                  <div className="rule-row" key={rule.key}>
                    <Field id={`start-${rule.key}`} name={`start-${rule.key}`} label="Inicio" type="time" required
                      value={rule.start} error={errors[`start-${rule.key}`]}
                      hint={!rule.start && dayRules.length > 1 ? 'Elegí un inicio que tenga lugar en este día.' : undefined}
                      onChange={(event) => updateRule({ ...rule, start: event.target.value })} />
                    <Field id={`end-${rule.key}`} name={`end-${rule.key}`} label="Fin" type="time" required
                      value={rule.end ?? autoEnd} error={errors[`end-${rule.key}`]}
                      onChange={(event) => updateRule({ ...rule, end: event.target.value || null })} />
                    <Button variant="plain" aria-label={`Quitar horario del ${day.toLowerCase()}${rule.start ? ` a las ${rule.start}` : ''}`}
                      onClick={() => onChange(rules.filter((row) => row.key !== rule.key))}>
                      Quitar
                    </Button>
                  </div>
                )
              })}
              <Button variant="secondary" aria-label={`Agregar horario para el ${day.toLowerCase()}`}
                onClick={() => addRule(weekday, dayRules)}>Agregar horario</Button>
            </fieldset>
          )
        })}
      </div>
    </>
  )
}
