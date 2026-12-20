import { RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { StatusPage } from "@/components/status-page";
import { PrimaryButton, SoftButton } from "@/components/ui-kit";
import { captureException } from "@/lib/sentry";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
    captureException(error, { componentStack: errorInfo.componentStack });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <StatusPage
          title="Something went wrong"
          actions={
            <>
              <PrimaryButton onClick={this.handleReset}>
                <RotateCcw />
                Try again
              </PrimaryButton>
              <SoftButton
                size="default"
                onClick={() => window.location.reload()}
              >
                Reload the page
              </SoftButton>
            </>
          }
        >
          <p>This part of the app crashed. Nothing you saved is lost.</p>
          {this.state.error && (
            <pre className="mt-3 max-h-32 overflow-auto rounded-lg border border-white/[0.07] bg-white/[0.03] p-3 text-left text-12 text-white/55">
              {this.state.error.message}
            </pre>
          )}
        </StatusPage>
      );
    }

    return this.props.children;
  }
}
