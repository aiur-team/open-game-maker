import { GlassButton, GlassPane } from '../../components/glass';
import '../signin/signin.css';

/** For an invite that got no answer: it is still good, so nobody should ask for a new one. */
export function InviteGap({ again }: { again: () => void }) {
  return (
    <main className="auth-screen">
      <GlassPane strong className="auth-card signin-form" role="alert">
        <p className="auth-refusal">Could not open your invite.</p>
        <GlassButton tone="go" size="lg" block onClick={again}>
          Try again
        </GlassButton>
      </GlassPane>
    </main>
  );
}
