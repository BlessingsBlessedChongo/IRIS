import { useEffect, useMemo, useRef, useState } from 'react'
import { DAMAGE_CLASSES, MIN_RESET_NOTE, PRIORITY, isDamageKey, lateralZone, positionAt } from '../engine/engine'
import { ALARM_TEXT, LATERAL_TEXT, formatPosition } from '../engine/messages'
import type { BeltState, Lateral, Priority } from '../engine/types'
import { setViewedBelt, switchToDemo, switchToFile, switchToWebcam } from '../feed/manager'
import type { BeltInfo, SourceKind } from '../feed/types'
import { configFor, operatorAcknowledge, operatorReset, operatorUnshelve, usePlant } from '../store/plant'
import { href } from '../store/router'
import { DemoBar } from '../ui/DemoBar'
import { AlarmCard, ackText } from '../ui/alarms'
import { LiveCanvas } from '../ui/camera'
import { beltStatus, cameraHealth, clock, clockShort, fixed } from '../ui/format'
import { LaneDiagram, StripMap, type StripMark } from '../ui/maps'
import { HealthText, PriorityMark, StateTag } from '../ui/marks'

function TripPanel({ belt, engine }: { belt: BeltInfo; engine: BeltState }) {
  const trip = engine.trip
  const evidence = usePlant((s) => (trip ? (s.evidence[`trip:${trip.alarmId}`] ?? s.evidence[trip.alarmId]) : undefined))
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (!trip) return null
  const alarm = engine.alarms.find((a) => a.id === trip.alarmId)
  const acked = !alarm || alarm.ackAtMs !== null
  const noteOk = note.trim().length >= MIN_RESET_NOTE

  const reset = (): void => {
    const result = operatorReset(belt.id, note)
    if (result.ok) {
      setNote('')
      setError(null)
    } else setError(result.error)
  }

  return (
    <section className="trip" aria-labelledby="trip-title">
      <div className="trip__head" role="alert">
        <PriorityMark priority={1} size={32} blink={!acked} />
        <h2 id="trip-title">
          BELT STOPPED — longitudinal tear confirmed at {formatPosition(trip.positionM, trip.lateral)}
        </h2>
      </div>
      <div className="trip__body">
        <div className="trip__evidence">
          {evidence ? (
            <img className="evidence" src={evidence} alt="Camera frame at the moment the belt was stopped, with the tear boxed" />
          ) : (
            <p className="empty">The evidence frame is no longer kept.</p>
          )}
        </div>
        <dl className="facts trip__facts">
          <div>
            <dt>Belt stopped</dt>
            <dd className="mono trip__time">{clock(trip.atMs)}</dd>
          </div>
          <div>
            <dt>Reason</dt>
            <dd>
              {trip.reason} <span className="mono small dim">score {trip.score.toFixed(2)}</span>
            </dd>
          </div>
          <div>
            <dt>Where</dt>
            <dd>
              {Math.round(trip.positionM)} m from the splice, {LATERAL_TEXT[trip.lateral]} · encoder (simulated)
            </dd>
          </div>
          <div>
            <dt>Command to PLC (simulated)</dt>
            <dd className="mono">{trip.command}</dd>
          </div>
          <div>
            <dt>Interlock</dt>
            <dd>Latched. The belt stays stopped until the trip is reset here.</dd>
          </div>
        </dl>
        <ol className="trip__steps">
          <li className={acked ? 'is-done' : ''}>
            <h3>1. Acknowledge the tear alarm</h3>
            {alarm && !acked ? (
              <button type="button" className="btn btn--primary" onClick={() => operatorAcknowledge(alarm.id)}>
                Acknowledge
              </button>
            ) : (
              <p className="small">{alarm ? ackText(alarm) : 'Acknowledged'}</p>
            )}
          </li>
          <li className={noteOk ? 'is-done' : ''}>
            <h3>
              <label htmlFor="trip-note">2. Inspect the belt and write what was found</label>
            </h3>
            <textarea
              id="trip-note"
              className="textarea"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Example: 1.2 m tear at right edge, belt clamped and patched"
              maxLength={300}
            />
            <p className="small dim">
              At least {MIN_RESET_NOTE} characters. <span className="mono">{note.trim().length}</span> typed.
            </p>
          </li>
          <li>
            <h3>3. Reset the trip</h3>
            <button type="button" className="btn btn--primary" onClick={reset} disabled={!acked || !noteOk}>
              Reset trip and restart belt
            </button>
            {error && (
              <p className="error-text small" role="alert">
                {error}
              </p>
            )}
          </li>
        </ol>
      </div>
    </section>
  )
}

function SourcePicker({ beltId, source }: { beltId: string; source: SourceKind }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const run = (job: Promise<void>): void => {
    setError(null)
    job.catch((e: unknown) => setError(e instanceof Error ? e.message : 'That source could not be opened.'))
  }
  return (
    <section className="panel">
      <h2>Camera source</h2>
      <div className="choices">
        <label className="choice">
          <input type="radio" name="source" checked={source === 'demo'} onChange={() => run(switchToDemo(beltId))} />
          Demo feed
        </label>
        <label className="choice">
          <input type="radio" name="source" checked={source === 'webcam'} onChange={() => run(switchToWebcam(beltId))} />
          This device’s camera
        </label>
        <label className="choice">
          <input type="radio" name="source" checked={source === 'file'} onChange={() => fileRef.current?.click()} />
          A video file
        </label>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="Video file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) run(switchToFile(beltId, file))
          e.target.value = ''
        }}
      />
      <p className="small dim">Your own pictures are analysed on this device and are not uploaded.</p>
      {error && (
        <p className="error-text small" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

const SOURCE_TEXT: Record<SourceKind, string> = { demo: 'Demo feed', webcam: 'This device’s camera', file: 'Video file' }

export function BeltView({ beltId }: { beltId: string }) {
  const belt = usePlant((s) => s.belts.find((b) => b.id === beltId))
  const engine = usePlant((s) => s.engines[beltId])
  const runtime = usePlant((s) => s.runtime[beltId])
  const detector = usePlant((s) => s.detector)

  useEffect(() => {
    setViewedBelt(beltId)
    return () => setViewedBelt(null)
  }, [beltId])

  const marks = useMemo<StripMark[]>(
    () =>
      (engine?.alarms ?? [])
        .filter((a) => isDamageKey(a.key) && a.positionM !== null && !a.notDamage)
        .map((a) => ({ id: a.id, positionM: a.positionM ?? 0, priority: a.priority })),
    [engine?.alarms],
  )

  if (!belt || !engine || !runtime) {
    return (
      <div className="screen">
        <h1>Belt not found</h1>
        <p>
          There is no belt “{beltId}” on this station. <a href={href.overview}>Back to the overview</a>
        </p>
      </div>
    )
  }

  const cfg = configFor(beltId)
  const status = beltStatus(engine, detector)
  const health = cameraHealth(engine, detector)
  const positionM = cfg && engine.lastTimeMs !== null ? positionAt(engine, cfg, engine.lastTimeMs) : null
  const open = engine.alarms.filter((a) => a.state !== 'CLEARED').sort((a, b) => a.priority - b.priority || b.raisedAtMs - a.raisedAtMs)
  const shelved = DAMAGE_CLASSES.filter((c) => engine.shelved[c])

  const lanesNow: Partial<Record<Lateral, Priority>> = {}
  for (const d of runtime.detections) {
    if (d.cls === 'joint') continue
    const lane = lateralZone(d.box)
    const p = PRIORITY[d.cls]
    if (!lanesNow[lane] || p < (lanesNow[lane] ?? 3)) lanesNow[lane] = p
  }
  const laneCounts: Record<Lateral, number> = { left: 0, centre: 0, right: 0 }
  for (const a of engine.alarms) {
    if (isDamageKey(a.key) && a.lateral && !a.notDamage) laneCounts[a.lateral] += 1
  }

  return (
    <div className="screen">
      <div className="screen__head">
        <p className="small">
          <a href={href.overview}>Overview</a> <span className="dim">/ Belt</span>
        </p>
        <div className="belt-title">
          <h1>
            <span className="mono">{belt.id}</span> {belt.name}
          </h1>
          <StateTag status={status} large />
        </div>
      </div>

      <TripPanel belt={belt} engine={engine} />

      <div className="belt-grid">
        <section className="live" aria-label="Camera">
          <div className="live__frame">
            <LiveCanvas beltId={belt.id} label={`Camera picture of ${belt.id}`} />
            {status === 'NOT MONITORED' && (
              <p className="live__blind">
                NOT MONITORED<span>{health.text}</span>
              </p>
            )}
            {status === 'STOPPED' && <p className="live__frozen">Belt stopped. Picture frozen.</p>}
          </div>
          <p className="small dim live__caption">
            {SOURCE_TEXT[runtime.source]} · analysed <span className="mono">{fixed(runtime.rateHz, 1)}</span> frames a second ·{' '}
            {runtime.detections.length === 0 ? 'nothing detected in this frame' : `${runtime.detections.length} in this frame`}
          </p>
        </section>

        <div className="belt-side">
          <section className="panel">
            <h2>Belt</h2>
            <dl className="readouts">
              <div>
                <dt>Speed</dt>
                <dd>
                  <span className="readouts__value mono">{status === 'STOPPED' ? '0.0' : belt.speedMs.toFixed(1)}</span> m/s
                </dd>
              </div>
              <div>
                <dt>Position, encoder (simulated)</dt>
                <dd>
                  <span className="readouts__value mono">{positionM === null ? '–' : Math.round(positionM)}</span> m of {belt.lengthM} m
                </dd>
              </div>
              <div>
                <dt>Camera</dt>
                <dd>
                  <HealthText health={health} />
                </dd>
              </div>
              <div>
                <dt>Belt width</dt>
                <dd>
                  <span className="mono">{belt.widthMm}</span> mm
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel">
            <h2>Along the belt</h2>
            <StripMap lengthM={belt.lengthM} positionM={positionM} marks={marks} />
            <h2 className="panel__second">Across the belt</h2>
            <LaneDiagram now={lanesNow} counts={laneCounts} />
          </section>
        </div>
      </div>

      <section className="panel">
        <h2>Active alarms on {belt.id}</h2>
        {open.length === 0 ? (
          <p className="empty">No active alarms.</p>
        ) : (
          <ul className="alarm-cards">
            {open.map((a) => (
              <AlarmCard key={a.id} alarm={a} />
            ))}
          </ul>
        )}
        {shelved.map((cls) => {
          const shelf = engine.shelved[cls]
          if (!shelf) return null
          return (
            <div key={cls} className="shelf">
              <p>
                <strong>Shelved:</strong> “{ALARM_TEXT[cls]}” is off on {belt.id} until{' '}
                <span className="mono">{clockShort(shelf.untilMs)}</span>. Marked not damage ({shelf.reason}) by {shelf.by}.
              </p>
              <button type="button" className="btn" onClick={() => operatorUnshelve(belt.id, cls)}>
                Un-shelve now
              </button>
            </div>
          )
        })}
      </section>

      <SourcePicker beltId={belt.id} source={runtime.source} />
      <DemoBar beltId={belt.id} />
    </div>
  )
}
