import { usePlant } from '../store/plant'
import { IrisMark } from '../ui/marks'

const SOURCE_URL = 'https://github.com/BlessingsBlessedChongo/IRIS'

type SourceRow = { pictures: number; damaged: number; alarm_raised: number; undamaged: number; false_alarm: number }
type Measured = {
  pictures: number
  damaged_pictures: number
  alarms_raised: number
  undamaged_pictures: number
  false_alarms: number
  sources: Record<string, SourceRow>
}

const SOURCE_NAMES: Record<string, string> = {
  lab: 'Test belt filmed from above',
  field: 'Mixed photographs and camera stills',
  mine: 'Hand-held photographs at an open-pit mine',
}

/** model.json's `measured` block, if it has the shape this screen knows how to show. */
function readMeasured(raw: unknown): Measured | null {
  if (raw === null || typeof raw !== 'object') return null
  const m = raw as Partial<Measured>
  const numbers = [m.pictures, m.damaged_pictures, m.alarms_raised, m.undamaged_pictures, m.false_alarms]
  if (numbers.some((n) => typeof n !== 'number') || m.sources === null || typeof m.sources !== 'object') return null
  return m as Measured
}

export function About() {
  const feed = usePlant((s) => s.feed)
  const belts = usePlant((s) => s.belts)
  const model = usePlant((s) => s.detector.model)
  const measured = readMeasured(model?.measured ?? null)

  return (
    <div className="screen about">
      <div className="screen__head">
        <div className="about__brand">
          <IrisMark size={40} />
          <div>
            <h1>IRIS</h1>
            <p className="dim">Intelligent Rip and Integrity System</p>
          </div>
        </div>
      </div>

      <section className="panel prose">
        <h2>Watch the film</h2>
        <p>A minute and a half: a tear passes the camera, the belt stops, and the operator restarts it.</p>
        <video className="film" controls preload="none" poster={`${import.meta.env.BASE_URL}video/meet-iris.jpg`}>
          <source src={`${import.meta.env.BASE_URL}video/meet-iris.mp4`} type="video/mp4" />
        </video>
      </section>

      <section className="panel prose">
        <h2>What it is</h2>
        <p>
          IRIS watches a conveyor belt through a camera and looks for damage: a tear running along the belt, a hole, or impact
          damage. When it is sure, it raises an alarm for the operator. For a confirmed tear it stops the belt, because a tear
          that keeps running can split a belt along its whole length.
        </p>
        <p>
          It also knows a joint when it sees one. A splice or a repair patch belongs on a belt, so IRIS writes it in the journal
          and never alarms on it.
        </p>
        <p>
          This is the operator station. The pictures are analysed here, in this browser. Nothing is sent to a server, and the
          journal is kept on this device only.
        </p>
      </section>

      <section className="panel prose">
        <h2>How it decides</h2>
        <ul>
          <li>One odd frame raises nothing. Damage must be seen in 3 of the last 5 analysed frames.</li>
          <li>A tear is priority 1. A hole or impact damage is priority 2: inspect at the next stop. Camera and detector faults are priority 3.</li>
          <li>A tear seen in 8 of the last 10 frames, with a strong score, stops the belt. The stop stays latched until an operator acknowledges the alarm, writes what was found and resets it.</li>
          <li>An alarm returns to normal after 10 frames without the damage. It stays in the list until somebody acknowledges it.</li>
          <li>If the camera is dark, blurred or silent, the belt is shown as NOT MONITORED. A blind camera never looks like a healthy belt.</li>
        </ul>
      </section>

      <section className="panel prose">
        <h2>Honest limits</h2>
        <p>
          <strong>Measured on public belt-damage pictures, not proven at a mine. The belt stop is simulated in this demo.</strong>
        </p>
        <ul>
          <li>The belts on this station are replays of held-back test pictures. They are not live plant cameras.</li>
          <li>Position along the belt comes from a simulated encoder. No PLC is connected: the Modbus command is shown, not sent.</li>
          <li>IRIS is an independent project. It is not affiliated with any mining company or equipment maker.</li>
        </ul>
      </section>

      <section className="panel prose">
        <h2>Measured results</h2>
        {measured === null ? (
          <p>Not measured yet. The model file on this station has no results recorded in model.json.</p>
        ) : (
          <>
            <p>
              Measured once, on {measured.pictures} test pictures the detector never trained on. The demo belts on this station
              use pictures from the first two rows.
            </p>
            <table className="measured">
              <thead>
                <tr>
                  <th scope="col">Kind of picture</th>
                  <th scope="col">Damaged pictures that raise an alarm</th>
                  <th scope="col">False alarms on undamaged belt</th>
                </tr>
              </thead>
              <tbody>
                {['lab', 'field', 'mine']
                  .filter((k) => measured.sources[k] !== undefined)
                  .map((k) => {
                    const r = measured.sources[k]!
                    return (
                      <tr key={k}>
                        <th scope="row">{SOURCE_NAMES[k]}</th>
                        <td className="mono">{r.alarm_raised} of {r.damaged}</td>
                        <td className="mono">{r.false_alarm} of {r.undamaged}</td>
                      </tr>
                    )
                  })}
                <tr className="measured__all">
                  <th scope="row">All</th>
                  <td className="mono">{measured.alarms_raised} of {measured.damaged_pictures}</td>
                  <td className="mono">{measured.false_alarms} of {measured.undamaged_pictures}</td>
                </tr>
              </tbody>
            </table>
            <p>
              The detector does not work on the hand-held mine photographs: there were too few to learn from. With a camera fixed
              above the belt it finds most damage, and it raised no false alarm on any undamaged test picture. The full tables and
              method are in docs/MEASURED.md in the source code.
            </p>
          </>
        )}
      </section>

      <section className="panel prose">
        <h2>Pictures and credits</h2>
        <p>{feed?.note ?? 'Held-back test pictures from public datasets.'}</p>
        <ul className="credits">
          {Object.entries(feed?.sources ?? {}).map(([key, source]) => {
            const used = belts.filter((b) => b.source === key).map((b) => b.id)
            return (
              <li key={key}>
                <a href={source.url} target="_blank" rel="noreferrer noopener">
                  {source.url.replace('https://', '')}
                </a>
                <span>
                  {source.about} Licence: {source.licence}.{used.length > 0 && ` Used for ${used.join(', ')}.`}
                </span>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="panel prose">
        <h2>Source code</h2>
        <p>
          <a href={SOURCE_URL} target="_blank" rel="noreferrer noopener">
            {SOURCE_URL.replace('https://', '')}
          </a>
        </p>
      </section>
    </div>
  )
}
