import { useState } from 'react'
import type { JournalType } from '../engine/messages'
import { useStore } from '../store/createStore'
import { usePlant, type JournalEntry } from '../store/plant'
import { sessionStore, type Session } from '../store/session'
import { clock, dateText } from '../ui/format'
import { PriorityMark } from '../ui/marks'

const TYPE_TEXT: Record<JournalType, string> = {
  alarm: 'Alarm raised',
  cleared: 'Returned to normal',
  ack: 'Acknowledged',
  'not-damage': 'Not damage',
  shelving: 'Shelving',
  trip: 'Belt stopped',
  reset: 'Trip reset',
  joint: 'Joint seen',
  camera: 'Camera or detector',
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function shiftReportCsv(entries: JournalEntry[], session: Session | null): string {
  const lines = [
    `IRIS shift report,Demo plant,Shift ${session?.shift ?? '-'},${csvCell(session?.name ?? '-')},${session?.role ?? '-'}`,
    'date,time,belt,type,priority,entry,operator',
    ...entries.map((e) =>
      [dateText(e.timeMs), clock(e.timeMs), e.beltId, TYPE_TEXT[e.type], e.priority === null ? '' : String(e.priority), csvCell(e.message), csvCell(e.operator ?? '')].join(','),
    ),
  ]
  return lines.join('\r\n') + '\r\n'
}

function download(name: string, text: string): void {
  // The BOM lets a spreadsheet read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function History() {
  const journal = usePlant((s) => s.journal)
  const belts = usePlant((s) => s.belts)
  const session = useStore(sessionStore, (s) => s)
  const [type, setType] = useState<JournalType | 'all'>('all')
  const [belt, setBelt] = useState('all')

  const shown = journal.filter((j) => (type === 'all' || j.type === type) && (belt === 'all' || j.beltId === belt)).reverse()
  const today = dateText(Date.now())

  return (
    <div className="screen">
      <div className="screen__head">
        <h1>History</h1>
        <p className="dim">
          Shift journal · <span className="mono">{shown.length}</span> of <span className="mono">{journal.length}</span> entries, newest first
        </p>
      </div>
      <p className="print-only">
        IRIS shift report · Demo plant · Shift {session?.shift} · {session?.name} ({session?.role}) · {today}
      </p>

      <div className="filters">
        <label className="field">
          <span>Type</span>
          <select className="select" value={type} onChange={(e) => setType(e.target.value as JournalType | 'all')}>
            <option value="all">Everything</option>
            {(Object.keys(TYPE_TEXT) as JournalType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_TEXT[t]}
              </option>
            ))}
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
        <div className="filters__bulk filters__bulk--row">
          <button
            type="button"
            className="btn"
            disabled={journal.length === 0}
            onClick={() => download(`iris-shift-${session?.shift ?? 'x'}-${today}.csv`, shiftReportCsv([...journal].reverse(), session))}
          >
            Export shift report
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="empty panel">{journal.length === 0 ? 'Nothing has happened this shift.' : 'No entries match these filters.'}</p>
      ) : (
        <div className="table journal-table" role="table" aria-label="Shift journal">
          <div className="table__head" role="row">
            <span role="columnheader">Time</span>
            <span role="columnheader">Belt</span>
            <span role="columnheader">Type</span>
            <span role="columnheader">Entry</span>
            <span role="columnheader">By</span>
          </div>
          {shown.map((j) => (
            <div key={j.id} className="table__row" role="row">
              <span role="cell" className="mono">
                {clock(j.timeMs)}
              </span>
              <span role="cell" className="mono">
                {j.beltId}
              </span>
              <span role="cell" className="journal-table__type">
                {j.priority !== null && (j.type === 'alarm' || j.type === 'trip' || j.type === 'camera') ? (
                  <PriorityMark priority={j.priority} size={18} />
                ) : (
                  <span className="journal-table__nomark" />
                )}
                {TYPE_TEXT[j.type]}
              </span>
              <span role="cell" className="journal-table__msg">
                {j.message}
              </span>
              <span role="cell" data-label="By">
                {j.operator ?? <span className="dim">System</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
