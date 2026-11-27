import { useState } from 'react'
import { ALARM_TEXT, STATE_TEXT, formatPosition } from '../engine/messages'
import type { Alarm } from '../engine/types'
import { operatorAcknowledge, usePlant } from '../store/plant'
import { href, navigate } from '../store/router'
import { Dialog } from '../ui/Dialog'
import { AlarmDetail, ackText, isUnacked, useAlarms } from '../ui/alarms'
import { clock } from '../ui/format'
import { PriorityMark } from '../ui/marks'

type StateFilter = 'open' | 'unack' | 'closed' | 'all'

const STATE_FILTERS: Array<{ value: StateFilter; label: string }> = [
  { value: 'open', label: 'Active list' },
  { value: 'unack', label: 'Not acknowledged' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All this shift' },
]

function matches(a: Alarm, state: StateFilter): boolean {
  if (state === 'open') return a.state !== 'CLEARED'
  if (state === 'unack') return isUnacked(a)
  if (state === 'closed') return a.state === 'CLEARED'
  return true
}

export function Alarms({ alarmId }: { alarmId: string | null }) {
  const alarms = useAlarms()
  const belts = usePlant((s) => s.belts)
  const [priority, setPriority] = useState('all')
  const [belt, setBelt] = useState('all')
  const [state, setState] = useState<StateFilter>('open')

  const visible = alarms.filter(
    (a) => matches(a, state) && (priority === 'all' || String(a.priority) === priority) && (belt === 'all' || a.beltId === belt),
  )
  // Priority 1 is never acknowledged in bulk: each one is read and acknowledged by itself.
  const bulk = visible.filter((a) => a.priority !== 1 && a.ackAtMs === null)
  const selected = alarmId ? alarms.find((a) => a.id === alarmId) : undefined

  return (
    <div className="screen">
      <div className="screen__head">
        <h1>Alarms</h1>
        <p className="dim">
          <span className="mono">{visible.length}</span> shown, newest first
        </p>
      </div>

      <div className="filters">
        <label className="field">
          <span>Priority</span>
          <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="all">All priorities</option>
            <option value="1">1 Critical</option>
            <option value="2">2 High</option>
            <option value="3">3 Low</option>
          </select>
        </label>
        <label className="field">
          <span>Belt</span>
          <select className="select" value={belt} onChange={(e) => setBelt(e.target.value)}>
            <option value="all">All belts</option>
            {belts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.id}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>State</span>
          <select className="select" value={state} onChange={(e) => setState(e.target.value as StateFilter)}>
            {STATE_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <div className="filters__bulk">
          <button type="button" className="btn" disabled={bulk.length === 0} onClick={() => bulk.forEach((a) => operatorAcknowledge(a.id))}>
            Acknowledge visible priority 2 and 3 ({bulk.length})
          </button>
          <p className="small dim">Priority 1 alarms are acknowledged one at a time.</p>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="empty panel">{state === 'open' ? 'No active alarms.' : 'No alarms match these filters.'}</p>
      ) : (
        <div className="table alarms-table" role="table" aria-label="Alarm list">
          <div className="table__head" role="row">
            <span role="columnheader">Priority</span>
            <span role="columnheader">Time</span>
            <span role="columnheader">Belt</span>
            <span role="columnheader">Alarm</span>
            <span role="columnheader">State</span>
            <span role="columnheader">Position</span>
            <span role="columnheader">Acknowledged by</span>
          </div>
          {visible.map((a) => (
            <a key={a.id} className={`table__row${isUnacked(a) ? ' is-unack' : ''}`} role="row" href={href.alarm(a.id)}>
              <span role="cell" className="alarms-table__mark">
                <PriorityMark priority={a.priority} size={24} blink={isUnacked(a)} />
              </span>
              <span role="cell" data-label="Time" className="mono">
                {clock(a.raisedAtMs)}
              </span>
              <span role="cell" data-label="Belt" className="mono">
                {a.beltId}
              </span>
              <span role="cell" className="alarms-table__msg">
                {ALARM_TEXT[a.key]}
                {a.tripped && <span className="tag">Belt stopped</span>}
              </span>
              <span role="cell" data-label="State">
                {STATE_TEXT[a.state]}
              </span>
              <span role="cell" data-label="Position">
                {formatPosition(a.positionM, a.lateral) || <span className="dim">–</span>}
              </span>
              <span role="cell" data-label="Operator">
                {ackText(a)}
              </span>
            </a>
          ))}
        </div>
      )}

      {alarmId && (
        <Dialog title={selected ? `${selected.beltId} alarm` : 'Alarm'} onClose={() => navigate(href.alarms)} wide>
          {selected ? <AlarmDetail alarm={selected} /> : <p className="empty">This alarm is no longer in the list.</p>}
          {selected && (
            <p>
              <a href={href.belt(selected.beltId)}>Open {selected.beltId} belt view</a>
            </p>
          )}
        </Dialog>
      )}
    </div>
  )
}
