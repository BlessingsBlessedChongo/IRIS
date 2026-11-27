import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}
interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('IRIS screen error', error, info.componentStack)
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="fault-page" role="alert">
        <h1>This screen stopped working</h1>
        <p>
          The operator station hit an error and cannot show this screen. Belts are NOT MONITORED from this window until it
          is reloaded.
        </p>
        <p className="mono small">{this.state.error.message}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          Reload the station
        </button>
      </div>
    )
  }
}
