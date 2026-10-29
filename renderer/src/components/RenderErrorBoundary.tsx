import { Component, type ErrorInfo, type ReactNode } from "react";

export class RenderErrorBoundary extends Component<
  {
    name: string;
    children: ReactNode;
    reloadOnRetry?: boolean;
  },
  { error: string }
> {
  state = { error: "" };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[Renderer error / ${this.props.name}]`,
      error.stack || error.message,
      info.componentStack,
    );
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="card" role="alert">
        <h2>Could not display {this.props.name}</h2>
        <p>{this.state.error}</p>
        <p>
          You can try again or switch to another tab. Error details are recorded
          in Logs.
        </p>
        <button
          type="button"
          onClick={() =>
            this.props.reloadOnRetry
              ? window.location.reload()
              : this.setState({ error: "" })
          }
        >
          {this.props.reloadOnRetry ? "Reload app" : "Try again"}
        </button>
      </section>
    );
  }
}
