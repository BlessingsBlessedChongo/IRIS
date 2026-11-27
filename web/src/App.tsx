import { useEffect } from 'react'
import { startStation } from './feed/manager'
import { About } from './screens/About'
import { TestPicture } from './screens/TestPicture'
import { Alarms } from './screens/Alarms'
import { BeltView } from './screens/BeltView'
import { History } from './screens/History'
import { Overview } from './screens/Overview'
import { SignIn } from './screens/SignIn'
import { System } from './screens/System'
import { useStore } from './store/createStore'
import { usePlant } from './store/plant'
import { useRoute, type Route } from './store/router'
import { sessionStore } from './store/session'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { Shell } from './ui/Shell'

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'overview':
      return <Overview />
    case 'belt':
      return <BeltView beltId={route.beltId} />
    case 'alarms':
      return <Alarms alarmId={route.alarmId} />
    case 'history':
      return <History />
    case 'test':
      return <TestPicture />
    case 'system':
      return <System />
    case 'about':
      return <About />
  }
}

export function App() {
  const session = useStore(sessionStore, (s) => s)
  const phase = usePlant((s) => s.phase)
  const error = usePlant((s) => s.error)
  const route = useRoute()

  useEffect(() => {
    void startStation()
  }, [])

  if (!session) return <SignIn />

  return (
    <Shell route={route}>
      {phase === 'loading' && <p className="empty panel">Starting the station.</p>}
      {phase === 'failed' && (
        <div className="fault-page" role="alert">
          <h1>The station could not start</h1>
          <p>The belt list did not load, so belts are NOT MONITORED.</p>
          <p className="mono small">{error}</p>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      )}
      {phase === 'ready' && (
        <ErrorBoundary key={route.name}>
          <Screen route={route} />
        </ErrorBoundary>
      )}
    </Shell>
  )
}
