import { Component, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router';

import { GlassButton } from '../components/glass/Glass';
import { captureError } from '../features/bug-report';

type BoundaryProps = {
  children: ReactNode;
  context: { route: string; gameId?: string };
};

type BoundaryState = { crashed: boolean };

/** Resources and the game's assets open over its editor (`routes/game`), which stays as it was behind them. */
const screenOf = (pathname: string) => pathname.replace(/^(\/g\/[^/]+)\/(?:resources|assets(?:\/scope)?)$/u, '$1');

export function ScreenErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const params = useParams();
  const spotlight = new URLSearchParams(location.search).get('spotlight')?.trim();
  const gameId = params.gameId?.trim() || spotlight || undefined;

  return (
    <Boundary
      key={`${screenOf(location.pathname)}:${location.pathname === '/all' ? '' : (gameId ?? '')}`}
      context={{ route: location.pathname, gameId }}
    >
      {children}
    </Boundary>
  );
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { crashed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { crashed: true };
  }

  componentDidUpdate(previous: BoundaryProps): void {
    const { route, gameId } = previous.context;
    if (this.state.crashed && (route !== this.props.context.route || gameId !== this.props.context.gameId)) {
      this.setState({ crashed: false });
    }
  }

  componentDidCatch(error: Error): void {
    captureError(error, this.props.context);
  }

  render() {
    if (this.state.crashed) {
      return (
        <div className="screen-error" role="alert">
          <GlassButton tone="go" size="lg" onClick={() => this.setState({ crashed: false })}>
            Try again
          </GlassButton>
        </div>
      );
    }

    return this.props.children;
  }
}
