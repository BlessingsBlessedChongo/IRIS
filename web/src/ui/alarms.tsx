import { useMemo, useState } from 'react'
import { FALSE_ALARM_REASONS, isDamageKey } from '../engine/engine'
import { ALARM_ADVICE, ALARM_TEXT, PRIORITY_WORD, STATE_TEXT, formatPosition } from '../engine/messages'
import type { Alarm, FalseAlarmReason } from '../engine/types'
import { operatorAcknowledge, operatorNotDamage, usePlant } from '../store/plant'
import { Dialog } from './Dialog'
import { clock, clockShort } from './format'
import { PriorityMark } from './marks'

/** Every alarm on every belt, newest first. */
export function useAlarms(): Alarm[] {
  const engines = usePlant((s) => s.engines)
  return useMemo(
    () =>
      Object.values(engines)
        .flatMap((e) => e.alarms)
        .sort((a, b) => b.raisedAtMs - a.raisedAtMs),
    [engines],
  )
}

export function isUnacked(alarm: Alarm): boolean {
  return alarm.state === 'UNACK_ACTIVE' || alarm.state === 'UNACK_CLEARED'
}

export function ackText(alarm: Alarm): string {
  if (alarm.notDamage) return `Not damage (${alarm.notDamage.reason}) by ${alarm.notDamage.by} · ${clockShort(alarm.notDamage.atMs)}`
  if (alarm.ackBy && alarm.ackAtMs !== null) return `Acknowledged by ${alarm.ackBy} · ${clockShort(alarm.ackAtMs)}`
  return 'Not acknowledged'
}

export function NotDamageDialog({ alarm, onClose }: { alarm: Alarm; onClose: () => void }) {
  const [reason, setReason] = useState<FalseAlarmReason | null>(null)
  const [error, setError] = useState<string | null>(null)
  const confirm = (): void => {
    if (!reason) {
      setError('Pick a reason.')
      return
    }
    const result = operatorNotDamage(alarm.id, reason)
    if (result.ok) onClose()
    else setError(result.error)
  }
  return (
    <Dialog title={`Not damage: ${ALARM_TEXT[alarm.key]}, ${alarm.beltId}`} onClose={onClose}>
      <p>
        This closes the alarm as a false alarm and shelves “{ALARM_TEXT[alarm.key]}” on {alarm.beltId} for 10 minutes. Other
        alarms on this belt stay on. You can remove the shelving at any time.
      </p>
      <fieldset className="field">
        <legend>What did the camera see?</legend>
        <div className="choices">
          {FALSE_ALARM_REASONS.map((r) => (
            <label key={r} className="choice">
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              {r.charAt(0).toUpperCase() + r.slice(1)}
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn btn--quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={confirm}>
          Mark as not damage
        </button>
      </div>
    </Dialog>
  )
}

export function AlarmActions({ alarm }: { alarm: Alarm }) {
  const [asking, setAsking] = useState(false)
  const canAck = alarm.ackAtMs === null
  const canDismiss = isDamageKey(alarm.key) && !alarm.notDamage && alarm.state !== 'CLEARED'
  if (!canAck && !canDismiss) return null
  return (
    <div className="actions">
      {canAck && (
        <button type="button" className="btn btn--primary" onClick={() => operatorAcknowledge(alarm.id)}>
          Acknowledge
        </button>
      )}
      {canDismiss && (
        <button type="button" className="btn" onClick={() => setAsking(true)}>
          Not damage
        </button>
      )}
      {asking && <NotDamageDialog alarm={alarm} onClose={() => setAsking(false)} />}
    </div>
  )
}

/** One alarm as a block: used in Belt view. */
export function AlarmCard({ alarm }: { alarm: Alarm }) {
  const where = formatPosition(alarm.positionM, alarm.lateral)
  return (
    <li className={`alarm-card alarm-card--p${alarm.priority}`}>
      <PriorityMark priority={alarm.priority} size={28} blink={isUnacked(alarm)} />
      <div className="alarm-card__text">
        <p className="alarm-card__title">
          {ALARM_TEXT[alarm.key]}
          {where && <span> at {where}</span>}
        </p>
        <p className="small dim">
          <span className="mono">{clock(alarm.raisedAtMs)}</span> · Priority {alarm.priority} ({PRIORITY_WORD[alarm.priority]}) ·{' '}
          {STATE_TEXT[alarm.state]}
        </p>
        <p className="small">{ALARM_ADVICE[alarm.key]}</p>
        <p className="small dim">
          {ackText(alarm)}
          {alarm.score !== null && <span className="mono"> · score {alarm.score.toFixed(2)}</span>}
        </p>
      </div>
      <AlarmActions alarm={alarm} />
    </li>
  )
}

export function AlarmDetail({ alarm }: { alarm: Alarm }) {
  const evidence = usePlant((s) => s.evidence[alarm.id])
  const where = formatPosition(alarm.positionM, alarm.lateral)
  return (
    <div className="detail">
      <div className="detail__head">
        <PriorityMark priority={alarm.priority} size={36} blink={isUnacked(alarm)} />
        <div>
          <p className="detail__title">{ALARM_TEXT[alarm.key]}</p>
          <p className="dim">
            Priority {alarm.priority} ({PRIORITY_WORD[alarm.priority]}) · {ALARM_ADVICE[alarm.key]}
          </p>
        </div>
      </div>
      {evidence ? (
        <img className="evidence" src={evidence} alt={`Camera frame when the alarm was raised: ${ALARM_TEXT[alarm.key]}`} />
      ) : (
        <p className="empty">No evidence frame is kept for this alarm.</p>
      )}
      <dl className="facts">
        <div>
          <dt>Belt</dt>
          <dd className="mono">{alarm.beltId}</dd>
        </div>
        <div>
          <dt>Raised</dt>
          <dd className="mono">{clock(alarm.raisedAtMs)}</dd>
        </div>
        <div>
          <dt>State</dt>
          <dd>{STATE_TEXT[alarm.state]}</dd>
        </div>
        <div>
          <dt>Position</dt>
          <dd>{where ? `${where} · encoder (simulated)` : 'Not applicable'}</dd>
        </div>
        <div>
          <dt>Operator</dt>
          <dd>{ackText(alarm)}</dd>
        </div>
        {alarm.clearedAtMs !== null && (
          <div>
            <dt>Returned to normal</dt>
            <dd className="mono">{clock(alarm.clearedAtMs)}</dd>
          </div>
        )}
        {alarm.tripped && (
          <div>
            <dt>Interlock</dt>
            <dd>This alarm stopped the belt.</dd>
          </div>
        )}
        <div>
          <dt>Detail</dt>
          <dd className="mono small">
            {alarm.id}
            {alarm.score !== null && ` · score ${alarm.score.toFixed(2)}`}
            {alarm.occurrences > 1 && ` · raised ${alarm.occurrences} times`}
          </dd>
        </div>
      </dl>
      <AlarmActions alarm={alarm} />
    </div>
  )
}
