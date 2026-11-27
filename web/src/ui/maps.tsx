import { LATERAL_TEXT } from '../engine/messages'
import type { Lateral, Priority } from '../engine/types'
import { PriorityMark } from './marks'

export interface StripMark {
  id: string
  positionM: number
  priority: Priority
}

/** The belt's full length as one bar: where the camera is reading now, and where damage was recorded. */
export function StripMap({ lengthM, positionM, marks }: { lengthM: number; positionM: number | null; marks: StripMark[] }) {
  const pct = (m: number): string => `${Math.min(100, Math.max(0, (m / lengthM) * 100)).toFixed(2)}%`
  return (
    <div className="strip">
      <div className="strip__track" role="img" aria-label={`Belt strip map, ${lengthM} metres. ${marks.length} damage marks this shift.`}>
        <div className="strip__belt" />
        {marks.map((m) => (
          <span key={m.id} className="strip__mark" style={{ left: pct(m.positionM) }}>
            <PriorityMark priority={m.priority} size={16} label={false} />
          </span>
        ))}
        {positionM !== null && (
          <span className="strip__camera" style={{ left: pct(positionM) }}>
            <span className="strip__camera-line" />
          </span>
        )}
      </div>
      <div className="strip__scale mono small dim">
        <span>0 m (splice)</span>
        <span>{lengthM} m</span>
      </div>
      <p className="small dim strip__key">
        <span className="strip__key-line" aria-hidden="true" /> under the camera now
        {marks.length > 0 && ' · shapes mark damage recorded this shift'}
      </p>
    </div>
  )
}

const LANES: Lateral[] = ['left', 'centre', 'right']

/** Across the belt: which third the camera sees damage in now, and how much each third has had this shift. */
export function LaneDiagram({
  now,
  counts,
}: {
  now: Partial<Record<Lateral, Priority>>
  counts: Record<Lateral, number>
}) {
  return (
    <div className="lanes">
      {LANES.map((lane) => {
        const p = now[lane]
        return (
          <div key={lane} className={`lanes__lane${p ? ` lanes__lane--p${p}` : ''}`}>
            <span className="lanes__name">{LATERAL_TEXT[lane].replace(/^./, (c) => c.toUpperCase())}</span>
            <span className="lanes__now">{p ? <PriorityMark priority={p} size={22} /> : <span className="dim small">Clear</span>}</span>
            <span className="small dim">
              <span className="mono">{counts[lane]}</span> this shift
            </span>
          </div>
        )
      })}
    </div>
  )
}
