import { Component, type ReactNode } from 'react';
import { isRouteErrorResponse, useLocation, useParams, useRouteError } from 'react-router';

import { captureError } from '../features/bug-report';
import { route as notFound } from '../routes/not-found/route';
import { DeadEnd } from '../routes/play/DeadEnd';
import { StudioBackdrop } from './StudioChrome';

type BoundaryProps = {
  children: ReactNode;
  context: { route: string; gameId?: string };
  /** The history entry on screen. */
  entry: string;
};

type BoundaryState = { crashed: boolean };

/**
 * Resources and the game's assets open over its editor (`routes/game`), which stays as it was behind them. The tabs of
 * Settings are one page: its Back and the tab just chosen stay, so neither a key press nor the focus is lost (#5267).
 */
const screenOf = (pathname: string) =>
  pathname.replace(/^(\/g\/[^/]+)\/(?:resources|assets(?:\/scope)?)$/u, '$1').replace(/^(\/settings)\/[^/]+$/u, '$1');

export function ScreenErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const params = useParams();
  const spotlight = new URLSearchParams(location.search).get('spotlight')?.trim();
  const gameId = params.gameId?.trim() || spotlight || undefined;

  return (
    <Boundary
      key={`${screenOf(location.pathname)}:${location.pathname === '/all' ? '' : (gameId ?? '')}`}
      context={{ route: location.pathname, gameId }}
      entry={location.key}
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

  /* Navigating away from a crash gives the screen another go, so "Your games" also works on the Games screen. */
  componentDidUpdate(previous: BoundaryProps, { crashed }: BoundaryState): void {
    if (crashed && previous.entry !== this.props.entry) this.setState({ crashed: false });
  }

  componentDidCatch(error: Error): void {
    captureError(error, this.props.context);
  }

  render() {
    if (this.state.crashed) return <Crashed onRetry={() => this.setState({ crashed: false })} />;
    return this.props.children;
  }
}

function Crashed({ onRetry }: { onRetry(): void }) {
  return <DeadEnd onRetry={onRetry}>Something went wrong.</DeadEnd>;
}

/** A crash no boundary above caught: a bare screen, or the app chrome itself, so none of the chrome is here (#3652). */
export function RouteCrash() {
  // The router's own 404, for an address the catch-all route can't match: one with a line break in it.
  const unknown = isRouteErrorResponse(useRouteError());
  return (
    <div className="app-chrome">
      <StudioBackdrop />
      <main>{unknown ? notFound.element : <Crashed onRetry={() => window.location.reload()} />}</main>
    </div>
  );
}
