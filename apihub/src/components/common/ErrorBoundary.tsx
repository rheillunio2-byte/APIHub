import { Component, type ErrorInfo, type ReactNode } from "react";

/** Catches render errors so one broken page never blanks the whole app. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("APIHub render error:", error.name, info.componentStack?.split("\n")[1]?.trim()); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page empty-state" role="alert">
        <h1>Something went wrong</h1>
        <p>This page hit an unexpected error. Your saved favorites and collections are not affected.</p>
        <div className="empty-actions">
          <button className="btn-primary" onClick={() => this.setState({ error: null })}>Try again</button>
          <a className="btn-secondary" href="/">Go home</a>
        </div>
      </div>
    );
  }
}
