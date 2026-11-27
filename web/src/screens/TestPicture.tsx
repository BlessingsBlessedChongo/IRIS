import { useEffect, useRef, useState } from 'react'
import type { DetClass, Detection } from '../engine/types'
import { detectPicture, isMock } from '../feed/manager'
import { usePlant } from '../store/plant'

interface Sample {
  file: string
  kind: string
  labelled: string[]
  labelsCover: string[]
}

interface Shown {
  url: string
  name: string
  sample: Sample | null
}

interface Outcome {
  detections: Detection[]
  inferMs: number
}

const CLASS_TEXT: Record<DetClass, string> = { tear: 'Tear', hole: 'Hole', impact: 'Impact damage', joint: 'Joint' }
const base = new URL(import.meta.env.BASE_URL, window.location.href).href

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('That file could not be read as a picture.'))
    image.src = url
  })
}

/** What the people who labelled a sample picture marked on it, in words. */
function labelText(sample: Sample): string {
  if (sample.labelled.length > 0) return sample.labelled.map((c) => CLASS_TEXT[c as DetClass] ?? c).join(', ').toLowerCase()
  return sample.labelsCover.length === 1 ? `no ${sample.labelsCover[0]}` : 'nothing'
}

/**
 * One picture, one run of the detector, the raw answer. No alarm rules are applied here:
 * this screen is for seeing what the detector does and does not find.
 */
export function TestPicture() {
  const detector = usePlant((s) => s.detector)
  const thresholds = detector.model?.thresholds ?? null
  const [samples, setSamples] = useState<Sample[]>([])
  const [shown, setShown] = useState<Shown | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const ownUrl = useRef<string | null>(null)
  const run = useRef(0)

  useEffect(() => {
    fetch(new URL('samples/samples.json', base))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json: { samples: Sample[] }) => setSamples(json.samples))
      .catch(() => setSamples([]))
    return () => {
      if (ownUrl.current) URL.revokeObjectURL(ownUrl.current)
    }
  }, [])

  const analyse = async (next: Shown): Promise<void> => {
    const mine = ++run.current
    setShown(next)
    setOutcome(null)
    setError('')
    setBusy(true)
    try {
      const image = await loadImage(next.url)
      const result = await detectPicture(image)
      if (mine !== run.current) return
      if (!result) setError('The detector is not loaded yet. Try again in a moment.')
      else setOutcome(result)
    } catch (e) {
      if (mine === run.current) setError(e instanceof Error ? e.message : 'The picture could not be analysed.')
    } finally {
      if (mine === run.current) setBusy(false)
    }
  }

  const pickFile = (file: File | undefined): void => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Choose a picture file (JPG or PNG).')
      return
    }
    if (ownUrl.current) URL.revokeObjectURL(ownUrl.current)
    ownUrl.current = URL.createObjectURL(file)
    void analyse({ url: ownUrl.current, name: file.name, sample: null })
  }

  const kept = thresholds && outcome ? outcome.detections.filter((d) => d.score >= thresholds[d.cls]).sort((a, b) => b.score - a.score) : []
  const damage = kept.filter((d) => d.cls !== 'joint')

  return (
    <div className="screen test">
      <div className="screen__head">
        <h1>Test a picture</h1>
        <p className="dim">See what the detector finds in one picture</p>
      </div>

      {detector.status === 'failed' && (
        <p className="panel" role="alert">
          The detector did not load, so pictures cannot be analysed. Reload the page to try again.
        </p>
      )}
      {isMock && <p className="panel">The stand-in detector is on (?mock=1). It finds nothing here; open the station without ?mock=1.</p>}

      <section className="panel">
        <h2>Choose a picture</h2>
        <div className="test__pick">
          <button type="button" className="btn btn--primary" onClick={() => fileRef.current?.click()} disabled={detector.status !== 'ready'}>
            Upload your own picture
          </button>
          <p className="small dim">A photograph of a conveyor belt works best. It is analysed in this browser and is not uploaded anywhere.</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label="Picture file"
          onChange={(e) => {
            pickFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {samples.length > 0 && (
          <>
            <p>Or try a sample. The detector never saw these while it was trained.</p>
            <ul className="test__samples">
              {samples.map((s, i) => {
                const url = new URL(`samples/${s.file}`, base).href
                return (
                  <li key={s.file}>
                    <button
                      type="button"
                      className="test__sample"
                      aria-pressed={shown?.url === url}
                      disabled={detector.status !== 'ready'}
                      onClick={() => void analyse({ url, name: `Sample ${i + 1}`, sample: s })}
                    >
                      <img src={url} alt="" loading="lazy" />
                      <span>Sample {i + 1}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </section>

      {shown && (
        <section className="panel test__result" aria-live="polite">
          <div className="test__frame">
            <img src={shown.url} alt={`${shown.name}, the picture being analysed`} />
            {kept.map((d, i) => (
              <span
                key={i}
                className={`test__box test__box--${d.cls === 'joint' ? 'joint' : d.cls === 'tear' ? 'p1' : 'p2'}`}
                style={{
                  left: `${d.box[0] * 100}%`,
                  top: `${d.box[1] * 100}%`,
                  width: `${(d.box[2] - d.box[0]) * 100}%`,
                  height: `${(d.box[3] - d.box[1]) * 100}%`,
                }}
              >
                <span className="test__tag">
                  {i + 1} {CLASS_TEXT[d.cls]}
                </span>
              </span>
            ))}
          </div>
          <div className="test__said">
            <h2>{shown.name}</h2>
            {busy && <p>Analysing the picture.</p>}
            {outcome && !busy && (
              <>
                <p className="test__verdict">{damage.length > 0 ? 'Damage found' : 'No damage found'}</p>
                {kept.length > 0 ? (
                  <ol className="test__list">
                    {kept.map((d, i) => (
                      <li key={i}>
                        <span>{CLASS_TEXT[d.cls]}</span>
                        <span className="mono">score {d.score.toFixed(2)}</span>
                        {d.cls === 'joint' && <span className="dim small">A joint belongs on a belt. It is noted, never alarmed.</span>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="dim">Nothing in this picture scored high enough to count.</p>
                )}
                {shown.sample && (
                  <p>
                    {shown.sample.kind}. The people who labelled this picture marked: <strong>{labelText(shown.sample)}</strong>.
                  </p>
                )}
                <p className="small dim">
                  Analysed in <span className="mono">{Math.round(outcome.inferMs)} ms</span> in this browser. On the station one picture never
                  raises an alarm: damage must show in 3 of the last 5 frames.
                </p>
              </>
            )}
          </div>
        </section>
      )}

      <section className="panel prose">
        <h2>What to expect</h2>
        <ul>
          <li>It was trained on about 1,600 public pictures. It does well on a belt seen from above by a fixed camera.</li>
          <li>It does poorly on hand-held photographs taken at an angle. Two of the samples show this.</li>
          <li>A picture that is not a conveyor belt can give any answer. The detector only knows belts.</li>
        </ul>
      </section>
    </div>
  )
}
