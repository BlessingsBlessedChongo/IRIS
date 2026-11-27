import { useEffect, useState, type ReactNode } from 'react'
import { ALARM_TEXT, formatPosition } from '../engine/messages'
import type { Priority } from '../engine/types'
import { isMock } from '../feed/manager'
import { useStore } from '../store/createStore'
import { usePlant } from '../store/plant'
import { href, type Route } from '../store/router'
import { effectiveTheme, endShift, sessionStore, settingsStore, updateSettings } from '../store/session'
import { Dialog } from './Dialog'
import { isUnacked, useAlarms } from './alarms'
import { clock } from './format'
import { IrisMark, PriorityMark } from './marks'

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}

function Clock() {
  const now = useNow(1000)
  return (
    <time className="topbar__clock mono" dateTime={new Date(now).toISOString()}>
      {clock(now)}
    </time>
  )
}

function AlarmSummary() {
  const alarms = useAlarms()
  const open = alarms.filter((a) => a.state !== 'CLEARED')
  return (
    <a className="summary" href={href.alarms} aria-label="Alarm summary. Open the alarm list.">
      {([1, 2, 3] as Priority[]).map((p) => {
        const mine = open.filter((a) => a.priority === p)
        return (
          <span key={p} className="summary__item" aria-label={`Priority ${p}: ${mine.length}`}>
            <PriorityMark priority={p} size={22} off={mine.length === 0} blink={mine.some(isUnacked)} label={false} />
            <span className="summary__count mono">{mine.length}</span>
          </span>
        )
      })}
    </a>
  )
}

function ThemeSwitch() {
  const theme = useStore(settingsStore, (s) => s.theme)
  const current = effectiveTheme(theme)
  const next = current === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className="btn btn--quiet topbar__theme"
      onClick={() => updateSettings({ theme: next })}
      title={`Switch to ${next === 'dark' ? 'Control room' : 'Daylight'}`}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M9 2a7 7 0 0 1 0 14z" fill="currentColor" />
      </svg>
      <span className="topbar__theme-text">{current === 'dark' ? 'Control room' : 'Daylight'}</span>
      <span className="sr-only">theme. Switch to {next === 'dark' ? 'Control room' : 'Daylight'}.</span>
    </button>
  )
}

function OperatorButton() {
  const session = useStore(sessionStore, (s) => s)
  const [open, setOpen] = useState(false)
  if (!session) return null
  return (
    <>
      <button type="button" className="btn btn--quiet topbar__operator" onClick={() => setOpen(true)}>
        <span className="topbar__operator-name">{session.name}</span>
        <span className="dim">Shift {session.shift}</span>
      </button>
      {open && (
        <Dialog title="Current shift" onClose={() => setOpen(false)}>
          <dl className="facts">
            <div>
              <dt>Name</dt>
              <dd>{session.name}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{session.role}</dd>
            </div>
            <div>
              <dt>Shift</dt>
              <dd>
                {session.shift}, started <span className="mono">{clock(session.startedMs)}</span>
              </dd>
            </div>
          </dl>
          <p className="dim">Ending the shift signs you out. The journal and the alarms stay on this station.</p>
          <div className="dialog__actions">
            <button type="button" className="btn btn--quiet" onClick={() => setOpen(false)}>
              Stay signed in
            </button>
            <button type="button" className="btn btn--primary" onClick={endShift}>
              End shift
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}

function Banner() {
  const alarms = useAlarms()
  const detector = usePlant((s) => s.detector)
  // The worst unacknowledged alarm leads; among equals, the newest (the list is newest first).
  const latest = [...alarms.filter(isUnacked)].sort((a, b) => a.priority - b.priority)[0]
  const where = latest ? formatPosition(latest.positionM, latest.lateral) : ''
  return (
    <>
      {detector.status === 'failed' && (
        <div className="notice notice--fault" role="alert">
          <PriorityMark priority={3} size={24} />
          <p>
            <strong>Detector failed to load — belts are NOT MONITORED.</strong>{' '}
            <span className="mono small">{detector.error}</span>
          </p>
        </div>
      )}
      {isMock && (
        <div className="notice">
          <p>
            Stand-in detector (<span className="mono">?mock=1</span>): boxes come from the picture labels, not from the model.
          </p>
        </div>
      )}
      {latest && (
        <a className={`banner banner--p${latest.priority}`} href={href.alarm(latest.id)}>
          <PriorityMark priority={latest.priority} size={26} blink />
          <span className="banner__text">
            <span className="mono">{clock(latest.raisedAtMs)}</span> <span className="mono banner__tag">{latest.beltId}</span>{' '}
            <strong>{ALARM_TEXT[latest.key]}</strong>
            {where && ` at ${where}`}
            <span className="banner__state"> · not acknowledged</span>
          </span>
          <span className="banner__open">Open</span>
        </a>
      )}
    </>
  )
}

const NAV: Array<{ name: Route['name']; label: string; short?: string; to: string }> = [
  { name: 'overview', label: 'Overview', to: href.overview },
  { name: 'alarms', label: 'Alarms', to: href.alarms },
  { name: 'history', label: 'History', to: href.history },
  { name: 'test', label: 'Test a picture', short: 'Test', to: href.test },
  { name: 'system', label: 'System', to: href.system },
  { name: 'about', label: 'About', to: href.about },
]

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const active = route.name === 'belt' ? 'overview' : route.name
  return (
    <div className="app">
      <header className="app__head">
        <div className="topbar">
          <a className="topbar__brand" href={href.overview} aria-label="IRIS, overview">
            <IrisMark size={26} />
            <span className="topbar__word">IRIS</span>
          </a>
          <span className="topbar__plant">Demo plant</span>
          <span className="topbar__gap" />
          <AlarmSummary />
          <OperatorButton />
          <Clock />
          <ThemeSwitch />
        </div>
        <Banner />
      </header>
      <nav className="rail" aria-label="Screens">
        {NAV.map((item) => (
          <a key={item.name} href={item.to} className="rail__item" aria-current={active === item.name ? 'page' : undefined}>
            <span className="rail__long">{item.label}</span>
            <span className="rail__short" aria-hidden="true">{item.short ?? item.label}</span>
          </a>
        ))}
      </nav>
      <main className="main" id="main">
        {children}
      </main>
    </div>
  )
}
