import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { crashed: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { crashed: true, error }
  }

  render() {
    if (this.state.crashed) {
      return (
        <div style={{
          minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: '#111827', color: '#f9fafb', fontFamily: 'sans-serif', textAlign: 'center',
          padding: 40,
        }}>
          <div>
            <div style={{ fontSize: 64, marginBottom: 16 }}>🏀</div>
            <h2 style={{ color: '#f97316', marginBottom: 8 }}>Something went wrong</h2>
            <p style={{ color: '#9ca3af', marginBottom: 24, maxWidth: 400 }}>
              BALLytics hit an unexpected error. Reload the page to try again.
            </p>
            <button onClick={() => window.location.reload()}>Reload</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
