import type { Alarm, AlarmKey, AlarmState, EngineEvent, Lateral, Priority, Trip } from './types'

export const ALARM_TEXT: Record<AlarmKey, string> = {
  tear: 'Longitudinal tear',
  hole: 'Hole in belt',
  impact: 'Impact damage',
  'camera-lost': 'Camera signal lost',
  'camera-dark': 'Camera view too dark',
  'camera-blurred': 'Camera view blurred or obstructed',
  'detector-slow': 'Detector running slow',
}

export const ALARM_ADVICE: Record<AlarmKey, string> = {
  tear: 'Stop the belt and inspect before restart.',
  hole: 'Inspect at next stop.',
  impact: 'Inspect at next stop.',
  'camera-lost': 'Belt is not monitored. Check the camera and its cable.',
  'camera-dark': 'Belt is not monitored. Check the lighting and the lens.',
  'camera-blurred': 'Belt is not monitored. Clean the lens or clear the obstruction.',
  'detector-slow': 'Damage may be seen late. Close other programs on this station.',
}

export const PRIORITY_WORD: Record<Priority, string> = { 1: 'Critical', 2: 'High', 3: 'Low' }

export const STATE_TEXT: Record<AlarmState, string> = {
  UNACK_ACTIVE: 'Active, not acknowledged',
  ACK_ACTIVE: 'Active, acknowledged',
  UNACK_CLEARED: 'Returned to normal, not acknowledged',
  CLEARED: 'Closed',
}

export const LATERAL_TEXT: Record<Lateral, string> = { left: 'left edge', centre: 'centre', right: 'right edge' }

export function formatPosition(positionM: number | null, lateral: Lateral | null): string {
  if (positionM === null) return ''
  const m = `${Math.round(positionM)} m`
  return lateral ? `${m}, ${LATERAL_TEXT[lateral]}` : m
}

export type JournalType = 'alarm' | 'cleared' | 'ack' | 'not-damage' | 'shelving' | 'trip' | 'reset' | 'joint' | 'camera'

export interface JournalLine {
  type: JournalType
  message: string
  priority: Priority | null
  operator: string | null
}

function isFault(key: AlarmKey): boolean {
  return key.startsWith('camera') || key === 'detector-slow'
}

/** The journal wording for one engine event. `alarm` is the alarm the event refers to, if any. */
export function describeEvent(event: EngineEvent, alarm: Alarm | null, trip: Trip | null = null): JournalLine {
  const where = alarm ? formatPosition(alarm.positionM, alarm.lateral) : ''
  const at = where ? ` at ${where}` : ''
  switch (event.type) {
    case 'alarm-raised':
      return {
        type: isFault(event.key) ? 'camera' : 'alarm',
        message: `${ALARM_TEXT[event.key]}${at}${event.again ? ' (again)' : ''}`,
        priority: event.priority,
        operator: null,
      }
    case 'alarm-cleared':
      return {
        type: isFault(event.key) ? 'camera' : 'cleared',
        message: `${ALARM_TEXT[event.key]}: returned to normal`,
        priority: alarm?.priority ?? null,
        operator: null,
      }
    case 'trip':
      return {
        type: 'trip',
        message: `Belt stopped. Longitudinal tear confirmed${trip ? ` at ${formatPosition(trip.positionM, trip.lateral)}` : at}`,
        priority: 1,
        operator: null,
      }
    case 'joint':
      return {
        type: 'joint',
        message: `Joint passed camera at ${formatPosition(event.positionM, event.lateral)}`,
        priority: null,
        operator: null,
      }
    case 'shelf-expired':
      return { type: 'shelving', message: `${ALARM_TEXT[event.key]}: shelving ended, alarms on again`, priority: null, operator: null }
    case 'acknowledged':
      return { type: 'ack', message: `${ALARM_TEXT[event.key]}: acknowledged`, priority: alarm?.priority ?? null, operator: event.operator }
    case 'not-damage':
      return {
        type: 'not-damage',
        message: `${ALARM_TEXT[event.key]}: marked not damage (${event.reason}), shelved for 10 minutes`,
        priority: alarm?.priority ?? null,
        operator: event.operator,
      }
    case 'unshelved':
      return { type: 'shelving', message: `${ALARM_TEXT[event.key]}: shelving removed, alarms on again`, priority: null, operator: event.operator }
    case 'reset':
      return { type: 'reset', message: `Trip reset, belt restarted. Note: ${event.note}`, priority: null, operator: event.operator }
  }
}
