export type DamageClass = 'tear' | 'hole' | 'impact'
export type DetClass = DamageClass | 'joint'
export type FaultKey = 'camera-lost' | 'camera-dark' | 'camera-blurred' | 'detector-slow'
export type AlarmKey = DamageClass | FaultKey

export type Priority = 1 | 2 | 3
export type Lateral = 'left' | 'centre' | 'right'

/** ISA-18.2 alarm states. */
export type AlarmState = 'UNACK_ACTIVE' | 'ACK_ACTIVE' | 'UNACK_CLEARED' | 'CLEARED'

/** x1, y1, x2, y2 as fractions (0..1) of the analysed frame. */
export type Box = [number, number, number, number]

export interface Detection {
  cls: DetClass
  score: number
  box: Box
}

export interface CameraReading {
  /** false = no picture arrived at this time. */
  ok: boolean
  /** Mean luma, 0..1. */
  brightness: number
  /** Variance of a Laplacian on a small greyscale copy. */
  sharpness: number
}

export interface FrameInput {
  timeMs: number
  detections: Detection[]
  camera: CameraReading
  /** How long the detector took for this frame, request to result. */
  detectorMs?: number
}

export type FalseAlarmReason = 'shadow' | 'water streak' | 'spillage' | 'joint' | 'other'

export interface Alarm {
  id: string
  beltId: string
  key: AlarmKey
  priority: Priority
  state: AlarmState
  raisedAtMs: number
  raisedFrame: number
  /** Times the condition came back before the alarm was acknowledged and cleared. */
  occurrences: number
  clearedAtMs: number | null
  ackBy: string | null
  ackAtMs: number | null
  positionM: number | null
  lateral: Lateral | null
  score: number | null
  box: Box | null
  tripped: boolean
  notDamage: { reason: FalseAlarmReason; by: string; atMs: number } | null
}

export interface Trip {
  alarmId: string
  atMs: number
  frame: number
  positionM: number
  lateral: Lateral
  score: number
  reason: string
  /** The command a PLC link would send. Simulated in this demo. */
  command: string
}

export interface ClassWindow {
  /** Best score per analysed frame, newest last; 0 = not seen. At most tripWindow long. */
  scores: number[]
  /** Consecutive analysed frames without the class. */
  missed: number
}

export interface BeltState {
  beltId: string
  belt: 'RUNNING' | 'STOPPED'
  /** Index of the last frame given to step(); -1 before the first. */
  frame: number
  lastTimeMs: number | null
  lastPictureMs: number | null
  signalRefMs: number | null
  encoderOriginMs: number | null
  stoppedAtMs: number | null
  windows: Record<DamageClass, ClassWindow>
  joint: { inSight: boolean; missed: number }
  health: {
    lost: boolean
    darkRun: number
    darkOkRun: number
    dark: boolean
    blurRun: number
    blurOkRun: number
    blurred: boolean
    slowRun: number
    slowOkRun: number
    slow: boolean
  }
  shelved: Partial<Record<DamageClass, { untilMs: number; by: string; reason: FalseAlarmReason }>>
  trip: Trip | null
  alarms: Alarm[]
  nextAlarm: number
}

export interface EngineConfig {
  beltId: string
  lengthM: number
  speedMs: number
  thresholds: Record<DetClass, number>
  confirmHits: number
  confirmWindow: number
  tripHits: number
  tripWindow: number
  tripScoreFloor: number
  clearFrames: number
  jointGapFrames: number
  healthFrames: number
  shelveMs: number
  cameraLostMs: number
  darkFloor: number
  sharpFloor: number
  slowMs: number
}

export type EngineEvent =
  | { type: 'alarm-raised'; frame: number; timeMs: number; key: AlarmKey; alarmId: string; priority: Priority; again: boolean; box: Box | null }
  | { type: 'alarm-cleared'; frame: number; timeMs: number; key: AlarmKey; alarmId: string; state: AlarmState }
  | { type: 'trip'; frame: number; timeMs: number; key: 'tear'; alarmId: string; box: Box | null }
  | { type: 'joint'; frame: number; timeMs: number; positionM: number; lateral: Lateral }
  | { type: 'shelf-expired'; frame: number; timeMs: number; key: DamageClass }
  | { type: 'acknowledged'; frame: number; timeMs: number; key: AlarmKey; alarmId: string; operator: string }
  | { type: 'not-damage'; frame: number; timeMs: number; key: AlarmKey; alarmId: string; operator: string; reason: FalseAlarmReason }
  | { type: 'unshelved'; frame: number; timeMs: number; key: DamageClass; operator: string }
  | { type: 'reset'; frame: number; timeMs: number; operator: string; note: string }

export type ActionResult = { ok: true; events: EngineEvent[] } | { ok: false; error: string }
