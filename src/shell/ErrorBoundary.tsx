//! React error boundary — catches render crashes in any view and shows a
//! recoverable fallback (plus an error toast) instead of a blank window.
import { Component, type ReactNode } from "react";
import { TerpState } from "@/shell/TerpState";
import { useTerp } from "@/store";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }) {
    console.error("[terp] render error", error, info.componentStack);
    useTerp.getState().pushToast(`Something crashed: ${error.message}`, "error");
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center gap-2 p-6 text-center">
          <TerpState state="storm" size={96} />
          <div className="text-danger text-[15px] font-medium">Something went wrong rendering this view.</div>
          <div className="text-dim text-[13px] max-w-[480px] break-words">{this.state.error.message}</div>
          <button
            className="mt-2 inline-flex items-center gap-1.5 px-2.5 h-7 rounded-sm border border-border text-[12.5px] text-muted hover:text-accent hover:border-accent/40 transition-colors"
            onClick={() => this.setState({ error: null })}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
