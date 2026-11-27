import type { Priority } from '../engine/types'
import { usePlant } from '../store/plant'
import { href } from '../store/router'
import { DemoBar } from '../ui/DemoBar'
import { TryIt } from '../ui/TryIt'
import { isUnacked } from '../ui/alarms'
import { Thumb } from '../ui/camera'
import { beltStatus, cameraHealth, clock } from '../ui/format'
import { HealthText, PriorityMark, StateTag } from '../ui/marks'

export function Overview() {
  const belts = usePlant((s) => s.belts)
  const engines = usePlant((s) => s.engines)
  const journal = usePlant((s) => s.journal)
  const detector = usePlant((s) => s.detector)

  return (
    <div className="screen">
      <div className="screen__head">
        <h1>Overview</h1>
        <p className="dim">{belts.length} belts on this station</p>
      </div>

      <TryIt />

      <div className="belts" role="table" aria-label="Belts">
        <div className="belts__head" role="row">
          <span role="columnheader">Belt</span>
          <span role="columnheader">State</span>
          <span role="columnheader">Speed</span>
          <span role="columnheader">Camera</span>
          <span role="columnheader">Active alarms</span>
          <span role="columnheader">Last event</span>
        </div>
        {belts.map((belt) => {
          const engine = engines[belt.id]
          const status = beltStatus(engine, detector)
          const health = cameraHealth(engine, detector)
          const open = (engine?.alarms ?? []).filter((a) => a.state !== 'CLEARED')
          const last = journal.findLast((j) => j.beltId === belt.id)
          return (
            <a key={belt.id} className="belts__row" role="row" href={href.belt(belt.id)}>
              <span className="belts__belt" role="cell">
                <Thumb beltId={belt.id} />
                <span>
                  <span className="belts__tag mono">{belt.id}</span>
                  <span className="belts__name">{belt.name}</span>
                </span>
              </span>
              <span role="cell" data-label="State">
                <StateTag status={status} />
              </span>
              <span role="cell" data-label="Speed" className="mono belts__value">
                {status === 'STOPPED' ? '0.0' : belt.speedMs.toFixed(1)} m/s
              </span>
              <span role="cell" data-label="Camera">
                <HealthText health={health} />
              </span>
              <span role="cell" data-label="Active alarms" className="belts__alarms">
                {open.length === 0 ? (
                  <span className="dim">None</span>
                ) : (
                  ([1, 2, 3] as Priority[]).map((p) => {
                    const mine = open.filter((a) => a.priority === p)
                    if (mine.length === 0) return null
                    return (
                      <span key={p} className="belts__count">
                        <PriorityMark priority={p} size={22} blink={mine.some(isUnacked)} />
                        <span className="mono">{mine.length}</span>
                      </span>
                    )
                  })
                )}
              </span>
              <span role="cell" data-label="Last event" className="belts__last">
                {last ? (
                  <>
                    <span className="mono dim">{clock(last.timeMs)}</span> {last.message.split('. Command')[0]}
                  </>
                ) : (
                  <span className="dim">Nothing this shift</span>
                )}
              </span>
            </a>
          )
        })}
      </div>

      <DemoBar />
    </div>
  )
}
