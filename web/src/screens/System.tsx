import { useEffect, useMemo, useState } from 'react'
import { isMock } from '../feed/manager'
import { thresholdList, usePlant } from '../store/plant'
import { cameraHealth, fixed } from '../ui/format'
import { HealthText } from '../ui/marks'

function useStorageEstimate(): string {
  const [text, setText] = useState('Measuring')
  const journal = usePlant((s) => s.journal.length)
  useEffect(() => {
    let live = true
    const estimate = navigator.storage?.estimate?.()
    if (!estimate) {
      setText('This browser does not report it')
      return
    }
    estimate
      .then((e) => {
        if (live) setText(`${((e.usage ?? 0) / 1_048_576).toFixed(1)} MB used by this site`)
      })
      .catch(() => live && setText('This browser does not report it'))
    return () => {
      live = false
    }
  }, [journal])
  return text
}

export function System() {
  const belts = usePlant((s) => s.belts)
  const engines = usePlant((s) => s.engines)
  const runtime = usePlant((s) => s.runtime)
  const detector = usePlant((s) => s.detector)
  const storage = usePlant((s) => s.storage)
  const evidenceCount = usePlant((s) => Object.keys(s.evidence).length)
  const journalCount = usePlant((s) => s.journal.length)
    const used = useStorageEstimate()
  const model = detector.model
  const thresholds = useMemo(() => thresholdList(model), [model])

  return (
    <div className="screen">
      <div className="screen__head">
        <h1>System</h1>
        <p className="dim">Cameras, detector and storage on this station</p>
      </div>

      <section className="panel">
        <h2>Cameras</h2>
        <div className="table system-table" role="table" aria-label="Cameras">
          <div className="table__head" role="row">
            <span role="columnheader">Camera</span>
            <span role="columnheader">Health</span>
            <span role="columnheader">Frames analysed</span>
            <span role="columnheader">Rate</span>
            <span role="columnheader">Detector, median</span>
            <span role="columnheader">Brightness</span>
            <span role="columnheader">Sharpness</span>
          </div>
          {belts.map((b) => {
            const r = runtime[b.id]
            const health = cameraHealth(engines[b.id], detector)
            return (
              <div key={b.id} className="table__row" role="row">
                <span role="cell" className="mono system-table__tag">
                  {b.id}
                </span>
                <span role="cell" data-label="Health">
                  <HealthText health={health} />
                  {engines[b.id]?.health.slow ? ' · detector slow' : ''}
                </span>
                <span role="cell" data-label="Frames analysed" className="mono">
                  {r?.frames ?? 0}
                </span>
                <span role="cell" data-label="Rate" className="mono">
                  {fixed(r?.rateHz, 1)} /s
                </span>
                <span role="cell" data-label="Detector, median" className="mono">
                  {fixed(r?.medianMs, 0)} ms
                </span>
                <span role="cell" data-label="Brightness" className="mono">
                  {r?.brightness === null || r?.brightness === undefined ? '–' : `${Math.round(r.brightness * 100)} %`}
                </span>
                <span role="cell" data-label="Sharpness" className="mono">
                  {fixed(r?.sharpness, 0)}
                </span>
              </div>
            )
          })}
        </div>
        <p className="small dim">
          The belt open in Belt view is analysed about 4 times a second; the others about once every 2 seconds. Sharpness is the
          variance of a Laplacian on a 64 × 64 grey copy of the frame.
        </p>
      </section>

      <section className="panel">
        <h2>Detector</h2>
        <dl className="facts">
          <div>
            <dt>Status</dt>
            <dd>
              {detector.status === 'ready' && (isMock ? 'Stand-in detector (?mock=1). The model is not in use.' : 'Loaded and answering')}
              {detector.status === 'loading' && 'Loading'}
              {detector.status === 'failed' && <strong>Failed to load — belts are NOT MONITORED. {detector.error}</strong>}
            </dd>
          </div>
          <div>
            <dt>Model file</dt>
            <dd className="mono">{model ? `model/${model.file}` : '–'}</dd>
          </div>
          <div>
            <dt>Input size</dt>
            <dd className="mono">{model ? `${model.size} × ${model.size}, RGB, frame stretched` : '–'}</dd>
          </div>
          <div>
            <dt>Output</dt>
            <dd className="mono">
              {detector.checked
                ? `${detector.checked.rows} rows × ${detector.checked.columns}, checked when the model loaded`
                : model
                  ? `${model.rows} rows × 6 expected, not checked`
                  : '–'}
            </dd>
          </div>
          <div>
            <dt>Backend</dt>
            <dd>{detector.backend ?? '–'}</dd>
          </div>
          <div>
            <dt>Classes and score thresholds</dt>
            <dd>
              <ul className="thresholds">
                {thresholds.map((t) => (
                  <li key={t.cls}>
                    {t.cls} <span className="mono">{t.value.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
              <span className="small dim">
                {model?.hasOwnThresholds ? 'Thresholds come from model.json.' : 'model.json gives no thresholds, so the default 0.30 is used.'}
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <h2>Storage</h2>
        <dl className="facts">
          <div>
            <dt>Kept in</dt>
            <dd>{storage === 'indexeddb' ? 'IndexedDB in this browser' : storage === 'memory' ? 'Memory only: it is lost when this tab closes' : '–'}</dd>
          </div>
          <div>
            <dt>Used</dt>
            <dd>{used}</dd>
          </div>
          <div>
            <dt>Journal entries</dt>
            <dd className="mono">{journalCount}</dd>
          </div>
          <div>
            <dt>Evidence pictures</dt>
            <dd>
              <span className="mono">{evidenceCount}</span> of 60 kept
            </dd>
          </div>
        </dl>
      </section>
    </div>
  )
}
