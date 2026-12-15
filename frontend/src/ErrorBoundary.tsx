import { Component, type ErrorInfo, type ReactNode } from "react";
import { T } from "./i18n";

// Prevents one component's render error from blanking the whole app. Shows the
// error inline so we can see what went wrong instead of a white screen.
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Log for debugging in the browser console.
    console.error("FlowScope render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="banner error" style={{ margin: 12 }}>
          <b>{T("Something went wrong rendering this view.")}</b>
          <div style={{ fontSize: 12, marginTop: 6 }}>{this.state.error.message}</div>
          <button
            className="seg"
            style={{ marginTop: 8 }}
            onClick={() => this.setState({ error: null })}
          >
            {T("Try again")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
