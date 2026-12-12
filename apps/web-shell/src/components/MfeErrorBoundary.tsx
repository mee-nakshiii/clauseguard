import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  remoteName: string;
  remoteUrl: string;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class MfeErrorBoundary extends React.Component<Props, State> {
  override state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || 'Remote module failed to load' };
  }

  override componentDidUpdate(prevProps: Props): void {
    if (prevProps.remoteName !== this.props.remoteName && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  override render() {
    if (this.state.hasError) {
      return (
        <div className="cg-card" style={{ borderColor: 'var(--cg-red-border)' }}>
          <div className="cg-alert cg-alert-red" style={{ marginBottom: 14 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Microfrontend Unavailable ({this.props.remoteName})</strong>
              <div style={{ marginTop: 4 }}>
                Could not load federated remote module from <code>{this.props.remoteUrl}</code>.
              </div>
              <div style={{ marginTop: 4, fontSize: 12 }}>Details: {this.state.errorMessage}</div>
            </div>
          </div>
          <button type="button" className="cg-btn cg-btn-primary" onClick={this.handleRetry}>
            <RefreshCw size={14} /> Retry Remote Load
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
