import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';

import {
  AGENT_DEFAULT_SCOPES,
  readAgentUserCode,
  type AgentScope,
  type AgentSignInDetails,
} from '@ogm/contracts/agents';

import { GlassButton, GlassCheckbox, GlassInput, GlassPane } from '../../components/glass';
import { ChatSignIn } from '../../features/build-chat/ChatSignIn';
import { needsChatConfirmation } from '../../features/build-chat/useChatConfirmation';
import { approveAgentSignIn, readAgentSignIn, refuseAgentSignIn } from '../../lib/api/agents';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import './connect-agent.css';

const RIGHTS: Record<AgentScope, string> = {
  read: 'See your games and work, and play the games you can play',
  make: 'Make and change games, and ask for work on them',
  publish: 'Publish to players, and approve finished work',
  share: 'Decide who can play and edit your games, and invite people',
  admin: 'Use your administrator rights: other people’s games, accounts and limits',
};

const errorCode = (error: unknown) =>
  error instanceof ApiError ? (error.body as { error?: string } | undefined)?.error : undefined;
const isStatus = (error: unknown, status: number) => error instanceof ApiError && error.status === status;

/** Another page that shows this one inside itself could lay its own picture over the button. */
const embedded = () => window.self !== window.top;

function EnterCode({ onCode }: { onCode(code: string): void }) {
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    const code = readAgentUserCode(typed);
    if (code) onCode(code);
    else setWrong(true);
  }
  return (
    <form className="agent-stack" onSubmit={submit}>
      <p>Enter the code that your agent shows.</p>
      <GlassInput
        aria-label="Code"
        autoCapitalize="characters"
        autoComplete="off"
        placeholder="XXXX-XXXX"
        required
        spellCheck={false}
        value={typed}
        onChange={(event) => {
          setWrong(false);
          setTyped(event.currentTarget.value);
        }}
      />
      {wrong && (
        <p className="auth-error" role="alert">
          A code has eight letters. Check it and try again.
        </p>
      )}
      <GlassButton tone="go" size="lg" block type="submit">
        Continue
      </GlassButton>
    </form>
  );
}

function Approval({ signIn, onDone }: { signIn: AgentSignInDetails; onDone(approved: boolean): void }) {
  const { data: session } = useSession();
  const [ticked, setTicked] = useState(() => signIn.scopes.filter((scope) => AGENT_DEFAULT_SCOPES.includes(scope)));
  const [confirming, setConfirming] = useState(false);
  const approve = useMutation({
    mutationFn: () => approveAgentSignIn(signIn.userCode, ticked),
    onSuccess: () => onDone(true),
    onError: (error) => setConfirming(needsChatConfirmation(error)),
  });
  const refuse = useMutation({
    mutationFn: () => refuseAgentSignIn(signIn.userCode),
    onSuccess: () => onDone(false),
  });
  const failed = refuse.error ?? (needsChatConfirmation(approve.error) ? null : approve.error);
  const busy = approve.isPending || refuse.isPending;

  return (
    <div className="agent-stack">
      <p className="agent-code">{signIn.userCode}</p>
      <p>
        Approve only if you started this yourself just now, and your agent shows this same code. Never approve a code
        that somebody sent you.
      </p>
      <dl className="agent-facts">
        <dt>Agent</dt>
        <dd>“{signIn.clientName}”</dd>
        <dt>Computer</dt>
        <dd>“{signIn.machineName}”</dd>
        {session?.user && (
          <>
            <dt>Acts as</dt>
            <dd>{session.user.name || session.user.email}</dd>
          </>
        )}
      </dl>
      <p>The agent gave these two names itself.</p>
      <fieldset className="agent-rights" disabled={busy || confirming}>
        <legend>It will be able to</legend>
        {signIn.scopes.map((scope) => (
          <GlassCheckbox
            key={scope}
            label={RIGHTS[scope]}
            checked={scope === 'read' || ticked.includes(scope)}
            disabled={scope === 'read'}
            onChange={(event) =>
              setTicked(event.currentTarget.checked ? [...ticked, scope] : ticked.filter((each) => each !== scope))
            }
          />
        ))}
      </fieldset>
      <p>It stays signed in until it is not used for 30 days. You can end it at any time in Settings.</p>
      {failed && (
        <p className="auth-error" role="alert">
          {isStatus(failed, 404)
            ? 'This code no longer works. Start again in your agent.'
            : 'That did not work. Try again.'}
        </p>
      )}
      {confirming && session?.user ? (
        <ChatSignIn
          viewerId={session.user.id}
          sends={false}
          onFinish={(confirmed) => {
            setConfirming(false);
            if (confirmed) approve.mutate();
          }}
        />
      ) : (
        <GlassButton tone="go" size="lg" block disabled={busy} onClick={() => approve.mutate()}>
          {approve.isPending ? 'Approving…' : 'Approve'}
        </GlassButton>
      )}
      <GlassButton tone="danger" size="lg" block disabled={busy} onClick={() => refuse.mutate()}>
        I didn’t start this
      </GlassButton>
    </div>
  );
}

function SignIn({ code, onOther }: { code: string; onOther(): void }) {
  const [approved, setApproved] = useState<boolean>();
  const signIn = useQuery({
    queryKey: ['agent-sign-in', code],
    queryFn: ({ signal }) => readAgentSignIn(code, signal),
    // The page must not change under the reader's finger, and each wrong code counts against the limit.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  if (approved === true) return <p role="status">Approved. Go back to your agent: it signs in by itself.</p>;
  if (approved === false)
    return (
      <p role="status">Refused. That agent got no access. If somebody sent you the code, do not answer them again.</p>
    );
  if (signIn.data) return <Approval signIn={signIn.data} onDone={setApproved} />;
  if (signIn.isPending) return <p role="status">Looking up the code…</p>;
  if (errorCode(signIn.error) === 'agent_sign_in_off')
    return <p role="alert">Agents cannot sign in to this Open Game Maker yet.</p>;
  const known = isStatus(signIn.error, 404) || isStatus(signIn.error, 429);
  return (
    <div className="agent-stack">
      <p className="auth-error" role="alert">
        {isStatus(signIn.error, 429)
          ? 'Too many wrong codes. Try again in an hour.'
          : known
            ? 'This code does not work, or no longer does. Start again in your agent.'
            : 'We could not look up the code.'}
      </p>
      <GlassButton size="lg" block onClick={() => (known ? onOther() : void signIn.refetch())}>
        {known ? 'Enter another code' : 'Try again'}
      </GlassButton>
    </div>
  );
}

/** Where a person lets an agent sign in as them (#4691). No board was ever drawn: it uses the glass parts alone. */
export function ConnectAgentScreen() {
  const [params, setParams] = useSearchParams();
  const code = readAgentUserCode(params.get('code') ?? '');
  let content: ReactNode;
  if (embedded()) content = <p role="alert">Open this page in a window of its own to go on.</p>;
  else if (code) content = <SignIn key={code} code={code} onOther={() => setParams({}, { replace: true })} />;
  else content = <EnterCode onCode={(typed) => setParams({ code: typed }, { replace: true })} />;
  return (
    <main
      className="auth-screen"
      onKeyDown={(event) => {
        // Preserve native Enter activation before spatial navigation handles the key.
        if (event.key === 'Enter') event.stopPropagation();
      }}
    >
      <GlassPane strong className="auth-card agent-card">
        <h1>Sign in an agent</h1>
        {content}
      </GlassPane>
    </main>
  );
}
