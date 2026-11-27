import { PRIORITY_WORD } from '../engine/messages'
import type { Priority } from '../engine/types'
import type { BeltStatus } from './format'

/** The IRIS mark: an aperture ring with one diagonal slit. */
export function IrisMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M8.2 15.8 15.8 8.2" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" />
    </svg>
  )
}

const SHAPES: Record<Priority, string> = {
  1: 'M2.5 2.5h19v19h-19z',
  2: 'M12 1.5 23 21.5H1z',
  3: 'M12 1 23 12 12 23 1 12z',
}
const DIGIT_Y: Record<Priority, number> = { 1: 17, 2: 19, 3: 17 }

/**
 * Priority is never colour alone: 1 is a square, 2 a triangle, 3 a diamond, each with its number.
 * `off` draws the outline only, for a zero count.
 */
export function PriorityMark({
  priority,
  size = 24,
  blink = false,
  off = false,
  label = true,
}: {
  priority: Priority
  size?: number
  blink?: boolean
  off?: boolean
  label?: boolean
}) {
  const cls = `mark mark--p${priority}${off ? ' mark--off' : ''}${blink ? ' blink' : ''}`
  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 24 24" role={label ? 'img' : undefined} aria-hidden={label ? undefined : true} aria-label={label ? `Priority ${priority}, ${PRIORITY_WORD[priority]}` : undefined}>
      <path className="mark__shape" d={SHAPES[priority]} />
      <text className="mark__digit" x="12" y={DIGIT_Y[priority]} textAnchor="middle">
        {priority}
      </text>
    </svg>
  )
}

/** Camera health in words; a fault gets the priority 3 diamond in front, never colour alone. */
export function HealthText({ health }: { health: { ok: boolean; text: string } }) {
  if (health.ok) return <>{health.text}</>
  return (
    <span className="warn">
      <span className="warn__mark" aria-hidden="true" />
      {health.text}
    </span>
  )
}

export function StateTag({ status, large = false }: { status: BeltStatus; large?: boolean }) {
  const kind = status === 'RUNNING' ? 'run' : status === 'STOPPED' ? 'stop' : 'blind'
  return (
    <span className={`state state--${kind}${large ? ' state--large' : ''}`}>
      <span className="state__mark" aria-hidden="true" />
      {status}
    </span>
  )
}
