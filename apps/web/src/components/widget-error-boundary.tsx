import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { SoftButton } from "@/components/ui-kit";
import { captureException } from "@/lib/sentry";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

// Keeps a render error in one widget, page or panel to the space it broke in,
// so the terminals and sessions beside it carry on. The ErrorBoundary at the
// route root replaces the whole app.
export class WidgetErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Widget render error:", error);
    captureException(error, { componentStack: info.componentStack });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center"
        >
          <AlertTriangle className="mb-1 size-4 text-warning" />
          <p className="text-13 text-white/80">Couldn't show this view</p>
          <p className="text-12 text-white/50">
            Something in it went wrong. The rest of Bessel keeps running.
          </p>
          <SoftButton
            className="mt-2"
            onClick={() => this.setState({ hasError: false })}
          >
            <RotateCcw />
            Try again
          </SoftButton>
        </div>
      );
    }
    return this.props.children;
  }
}
