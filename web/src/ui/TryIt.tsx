import { useEffect } from 'react'
import { replayDamage, setCovered } from '../feed/manager'
import { useStore } from '../store/createStore'
import { usePlant } from '../store/plant'
import { href } from '../store/router'
import { settingsStore, updateSettings } from '../store/session'

/**
 * A short guide for a first visit. Each step ticks itself off from what actually happened on the
 * station (the journal and the cameras), not from a button press.
 */
export function TryIt() {
  const hidden = useStore(settingsStore, (s) => s.guideHidden)
  const coveredOnce = useStore(settingsStore, (s) => s.guideCovered)
  const belts = usePlant((s) => s.belts)
  const engines = usePlant((s) => s.engines)
  const journal = usePlant((s) => s.journal)
  const runtime = usePlant((s) => s.runtime)
  const ready = usePlant((s) => s.detector.status === 'ready')

  const tearBelt = belts[0]?.id ?? null
  const coverBelt = belts[1]?.id ?? tearBelt
  const stopped = belts.find((b) => engines[b.id]?.belt === 'STOPPED')?.id ?? null
  const tripped = journal.some((j) => j.type === 'trip')
  const reset = journal.some((j) => j.type === 'reset')
  const coveredNow = coverBelt ? (runtime[coverBelt]?.covered ?? false) : false
  const anyCovered = Object.values(runtime).some((r) => r.covered)

  useEffect(() => {
    if (anyCovered && !coveredOnce) updateSettings({ guideCovered: true })
  }, [anyCovered, coveredOnce])

  if (hidden) {
    return (
      <p className="guide-show">
        <button type="button" className="btn btn--quiet" onClick={() => updateSettings({ guideHidden: false })}>
          Show the guide
        </button>
      </p>
    )
  }

  return (
    <section className="guide" aria-labelledby="guide-title">
      <div className="guide__head">
        <h2 id="guide-title">New here? Try these</h2>
        <button type="button" className="btn btn--quiet" onClick={() => updateSettings({ guideHidden: true })}>
          Hide the guide
        </button>
      </div>
      <ol className="guide__steps">
        <li className={tripped ? 'is-done' : undefined}>
          <h3>Let a tear pass the camera</h3>
          <p>The detector has to see it in 8 of 10 frames. Then the belt stops by itself, in about 10 seconds.</p>
          <button type="button" className="btn" disabled={!ready || !tearBelt} onClick={() => tearBelt && replayDamage(tearBelt, 'tear')}>
            Show a tear on {tearBelt ?? 'a belt'}
          </button>
        </li>
        <li className={reset ? 'is-done' : undefined}>
          <h3>Restart the stopped belt</h3>
          <p>Acknowledge the alarm, write what you found, then reset. The belt will not restart without the note.</p>
          {stopped ? (
            <a className="btn" href={href.belt(stopped)}>
              Open {stopped}
            </a>
          ) : (
            <span className="small dim">{reset ? 'Done.' : 'Waiting for a belt to stop.'}</span>
          )}
        </li>
        <li className={coveredOnce ? 'is-done' : undefined}>
          <h3>Blind a camera</h3>
          <p>A belt nobody can see must never look healthy. Watch its state change to NOT MONITORED.</p>
          <button type="button" className="btn" disabled={!coverBelt} onClick={() => coverBelt && setCovered(coverBelt, !coveredNow)}>
            {coveredNow ? `Uncover the ${coverBelt} camera` : `Cover the ${coverBelt ?? ''} camera`}
          </button>
        </li>
        <li>
          <h3>Test your own picture</h3>
          <p>Upload a belt photograph, or pick a sample, and see what the detector finds.</p>
          <a className="btn" href={href.test}>
            Test a picture
          </a>
        </li>
      </ol>
    </section>
  )
}
