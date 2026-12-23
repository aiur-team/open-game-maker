import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import { GlassPane } from '../../components/glass/Glass';
import { InviteGap } from '../join/InviteGap';
import { useInvite } from '../join/useInvite';
import '../signin/signin.css';

type AcceptedInvite = { kind: 'play'; gameId: string } | { kind: 'room'; gameId: string; roomId: string };

export function WelcomeScreen() {
  const [params] = useSearchParams();
  const token = params.get('invite');
  const navigate = useNavigate();
  const { accepted, refused, failed, again } = useInvite<AcceptedInvite>(
    token ? `/invites/${encodeURIComponent(token)}/accept` : undefined,
    { method: 'POST' },
  );

  useEffect(() => {
    if (!token) navigate('/', { replace: true });
    else if (accepted)
      navigate(accepted.kind === 'play' ? `/g/${encodeURIComponent(accepted.gameId)}` : '/', { replace: true });
  }, [accepted, navigate, token]);

  if (failed) return <InviteGap again={again} />;
  return (
    <main className="auth-screen">
      <GlassPane strong className="auth-card">
        <h1>Welcome</h1>
        {refused ? (
          <p role="alert">This invitation could not be accepted. Ask for a new invite.</p>
        ) : (
          <p role="status">Joining…</p>
        )}
      </GlassPane>
    </main>
  );
}

export const route: ScreenRoute = { path: '/welcome', element: <WelcomeScreen />, chrome: 'bare', auth: 'required' };
