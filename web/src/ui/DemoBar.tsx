import { useState } from 'react'
import { replayDamage, setCovered, wipeDemoData } from '../feed/manager'
import type { DamageKind } from '../feed/types'
import { useStore } from '../store/createStore'
import { usePlant } from '../store/plant'
import { settingsStore, updateSettings } from '../store/session'
import { Dialog } from './Dialog'

/**
 * Everything that drives the demonstration lives here, in one marked bar,
 * so nobody takes a demo button for a plant control.
 */
export function DemoBar({ beltId }: { beltId?: string }) {
  const belts = usePlant((s) => s.belts)
  const runtime = usePlant((s) => s.runtime)
  const detectorReady = usePlant((s) => s.detector.status === 'ready')
  const autoEvents = useStore(settingsStore, (s) => s.autoEvents)
  const [target, setTarget] = useState<string>(beltId ?? 'random')
  const [kind, setKind] = useState<DamageKind>('any')
  const [said, setSaid] = useState('')
  const [confirming, setConfirming] = useState(false)
  const chosen = beltId ?? target
  const coverBelt = chosen === 'random' ? null : chosen
  const covered = coverBelt ? (runtime[coverBelt]?.covered ?? false) : false

  const replay = (): void => {
    const got = replayDamage(chosen, kind)
    setSaid(got ? `Damage picture now in front of the ${got} camera.` : 'No belt is free for a damage event right now.')
  }

  return (
    <section className="demo" aria-labelledby="demo-title">
      <div className="demo__head">
        <h2 id="demo-title">Demo controls</h2>
        <p className="small dim">These drive the demonstration. They are not plant controls.</p>
      </div>
      <div className="demo__row">
        {!beltId && (
          <label className="field demo__field">
            <span>Belt</span>
            <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="random">Random belt</option>
              {belts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field demo__field">
          <span>Damage</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as DamageKind)}>
            <option value="any">Any</option>
            <option value="tear">Tear</option>
            <option value="other">Hole or impact</option>
          </select>
        </label>
        <button type="button" className="btn" onClick={replay} disabled={!detectorReady}>
          Replay a damage event
        </button>
        <label className="choice">
          <input type="checkbox" checked={autoEvents} onChange={(e) => updateSettings({ autoEvents: e.target.checked })} />
          Automatic events
        </label>
        <label className="choice">
          <input
            type="checkbox"
            checked={covered}
            disabled={!coverBelt}
            onChange={(e) => coverBelt && setCovered(coverBelt, e.target.checked)}
          />
          Cover the camera{coverBelt ? ` (${coverBelt})` : ' (pick a belt)'}
        </label>
        <button type="button" className="btn btn--quiet" onClick={() => setConfirming(true)}>
          Clear demo data
        </button>
      </div>
      <p className="small demo__said" role="status">
        {said || (autoEvents ? 'A damage event also happens by itself every 60 to 90 seconds on a random belt.' : 'Automatic events are off.')}
      </p>
      {confirming && (
        <Dialog title="Clear demo data" onClose={() => setConfirming(false)}>
          <p>This wipes the journal, every alarm, the evidence pictures and each belt’s state from this browser.</p>
          <div className="dialog__actions">
            <button type="button" className="btn btn--quiet" onClick={() => setConfirming(false)}>
              Keep the data
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                void wipeDemoData()
                setSaid('Demo data cleared.')
                setConfirming(false)
              }}
            >
              Clear demo data
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
