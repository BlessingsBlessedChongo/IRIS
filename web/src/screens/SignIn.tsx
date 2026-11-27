import { useState, type FormEvent } from 'react'
import { startShift, type Role, type Shift } from '../store/session'
import { IrisMark } from '../ui/marks'

const ROLES: Role[] = ['Operator', 'Supervisor']
const SHIFTS: Shift[] = ['A', 'B', 'C']

export function SignIn() {
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('Operator')
  const [shift, setShift] = useState<Shift>('A')
  const [error, setError] = useState<string | null>(null)

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (name.trim().length < 2) {
      setError('Type your name. It is written next to everything you acknowledge.')
      return
    }
    startShift(name, role, shift)
  }

  return (
    <main className="signin">
      <form className="signin__card" onSubmit={submit} noValidate>
        <div className="signin__brand">
          <IrisMark size={36} />
          <div>
            <p className="signin__word">IRIS</p>
            <p className="dim small">Intelligent Rip and Integrity System</p>
          </div>
        </div>
        <h1>Start a shift</h1>
        <label className="field">
          <span>Your name</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            placeholder="N. Banda"
            maxLength={40}
            autoFocus
            aria-invalid={error ? true : undefined}
          />
        </label>
        <fieldset className="field">
          <legend>Role</legend>
          <div className="choices">
            {ROLES.map((r) => (
              <label key={r} className="choice">
                <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="field">
          <legend>Shift</legend>
          <div className="choices">
            {SHIFTS.map((s) => (
              <label key={s} className="choice">
                <input type="radio" name="shift" checked={shift === s} onChange={() => setShift(s)} />
                Shift {s}
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn--primary signin__go">
          Start shift
        </button>
        <p className="dim small">Demo station. Nothing leaves this browser.</p>
        <p className="small">
          <a href={`${import.meta.env.BASE_URL}video/meet-iris.mp4`} target="_blank" rel="noreferrer noopener">
            Watch a 90-second film of the station
          </a>
        </p>
      </form>
    </main>
  )
}
