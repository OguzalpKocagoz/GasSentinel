import { Component } from 'react'

/** Bir bölüm hata verirse bütün site beyaz ekrana düşmez; yalnızca o bölümün yerinde uyarı çıkar. */
export default class ErrorBoundary extends Component {
  state = { failed: false, message: '' }

  static getDerivedStateFromError(error) {
    return { failed: true, message: error?.message || '' }
  }

  componentDidCatch(error) {
    console.error('Bölüm gösterilemedi:', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="error">
        Bu bölüm gösterilemedi{this.state.message ? `: ${this.state.message}` : '.'}{' '}
        <button type="button" className="btn ghost small" onClick={() => this.setState({ failed: false })}>
          Tekrar dene
        </button>
      </div>
    )
  }
}
