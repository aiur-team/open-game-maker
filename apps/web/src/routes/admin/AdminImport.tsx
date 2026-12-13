import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { gamePath } from '@ogm/contracts/browser';

import {
  GlassButton,
  GlassField,
  GlassInput,
  GlassPane,
  GlassSegmented,
  GlassSelect,
  GlassStatus,
} from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { SettingsPage } from '../settings/SettingsPage';
import { importAdminGame, useAdminBudget, useAllowedUsers } from './api';
import { AdminError, adminAccountChanged, FreshSignIn, needsFreshSignIn } from './AdminError';
import type { AdminImportGameInput, AdminImportGameResult, AllowListRole } from './types';
import './admin-import.css';

const ownerTones = { admin: 'info', maker: 'live', player: 'go' } as const;
const ownerField = 'admin-import-owner';
const gameOptions = [
  { value: 'listed', label: 'Listed' },
  { value: 'private', label: 'Private' },
];
const repoOptions = [
  { value: 'public', label: 'Public' },
  { value: 'private', label: 'Private' },
];

type Owner = { id: string; label: string; role: AllowListRole };
type Submission = { input: AdminImportGameInput; ownerLabel: string; userId: string };

function parseRepository(value: string): { owner: string; name: string } | null {
  const path = /^https:\/\/github\.com\/([^?#]+)(?:[?#].*)?$/iu.exec(value)?.[1] ?? value;
  const match = /^([a-z\d](?:[a-z\d-]*[a-z\d])?)\/([a-z\d._-]+)\/?$/iu.exec(path);
  if (!match?.[1] || !match[2]) return null;
  const name = match[2].replace(/\.git$/iu, '');
  return name && name !== '.' && name !== '..' ? { owner: match[1], name } : null;
}

const importErrors: Readonly<Record<string, string>> = {
  invalid_request: 'Check the form and try again.',
  repo_owner_invalid: 'Enter a valid GitHub repository.',
  repo_name_invalid: 'Enter a valid GitHub repository.',
  repo_path_invalid: 'Enter a folder in the form games/my-game.',
  game_slug_reserved: 'This game folder name is reserved. Choose another name.',
  game_slug_taken: 'A game already uses this folder name.',
  game_repo_already_registered: 'This repository folder is already registered.',
  game_daemon_already_registered: 'A daemon is already registered for this game.',
  daemon_port_taken: 'A daemon is already using this port.',
  assets_lock_unreadable: 'The checkout contains an unreadable asset manifest.',
  private_assets_locked: 'This game uses assets that cannot be listed. Choose Private or replace those assets.',
};

function apiCode(error: unknown): string | undefined {
  if (error instanceof ApiError && error.body && typeof error.body === 'object' && 'error' in error.body) {
    return typeof error.body.error === 'string' ? error.body.error : undefined;
  }
}

export function AdminImport() {
  const { data: session } = useSession();
  const budget = useAdminBudget('always');
  const allowedUsers = useAllowedUsers('always');
  const [formOpened, setFormOpened] = useState(false);
  const [chosenOwner, setChosenOwner] = useState<Owner | null>(null);
  const [visibility, setVisibility] = useState<AdminImportGameInput['visibility']>('listed');
  const [repoVisibility, setRepoVisibility] = useState<AdminImportGameInput['repoVisibility']>('private');
  const [validation, setValidation] = useState<string>();
  const submitting = useRef(false);
  const navigate = useNavigate();

  const directoryChecked = budget.isFetchedAfterMount && allowedUsers.isFetchedAfterMount;
  const directoryNeedsSignIn =
    (budget.isFetchedAfterMount && needsFreshSignIn(budget.error)) ||
    (allowedUsers.isFetchedAfterMount && needsFreshSignIn(allowedUsers.error));
  useEffect(() => {
    // Keep an open form mounted so a later refresh cannot discard the draft.
    if (directoryChecked && !directoryNeedsSignIn) setFormOpened(true);
  }, [directoryChecked, directoryNeedsSignIn]);

  const mutation = useMutation({
    mutationFn: ({ input, userId }: Submission) => importAdminGame(input, userId),
    networkMode: 'always',
    onSettled: () => {
      submitting.current = false;
    },
  });
  const signInRequired = directoryNeedsSignIn || needsFreshSignIn(mutation.error);
  const accountChanged = adminAccountChanged(mutation.error);
  const code = apiCode(mutation.error);
  const ownerError = code === 'account_not_found' ? "Players can't own a game. Pick a maker or admin." : undefined;
  const outcomeUncertain = !(mutation.error instanceof ApiError) || mutation.error.status >= 500;
  const error =
    validation ??
    (mutation.isError && !ownerError
      ? ((code && Object.hasOwn(importErrors, code) ? importErrors[code] : undefined) ??
        (outcomeUncertain
          ? 'Could not confirm the import. Check the game list before retrying.'
          : 'Could not import the game. Try again.'))
      : undefined);
  const names = new Map(allowedUsers.data?.users.map(({ email, name }) => [email.toLowerCase(), name]));
  const owners =
    budget.data?.accounts
      .filter(({ userId }) => userId !== session?.user.id)
      .map(({ userId, email, role }) => ({ id: userId, label: names.get(email.toLowerCase()) || email, role })) ?? [];
  // Keep a selected account visible if the directory changes while editing. The endpoint verifies its current role.
  if (chosenOwner && !owners.some(({ id }) => id === chosenOwner.id)) owners.push(chosenOwner);
  const currentUser = session?.user;
  const currentLabel =
    (currentUser && (names.get(currentUser.email.toLowerCase()) || currentUser.name || currentUser.email)) || 'You';
  const owner = owners.find(({ id }) => id === chosenOwner?.id);
  const ownerLabel = owner?.label ?? currentLabel;
  const ownerInitial = ownerLabel.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? '?';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentUser || submitting.current || signInRequired || accountChanged) return;
    mutation.reset();
    setValidation(undefined);
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const repo = parseRepository(String(form.get('repo') ?? '').trim());
    const path = String(form.get('path') ?? '').trim();
    const rawPort = String(form.get('port') ?? '').trim();
    const port = Number(rawPort);
    const checkoutPath = String(form.get('checkout') ?? '').trim();
    if (!repo) {
      setValidation('Enter a GitHub repository URL or owner/repository.');
      return;
    }
    if (!/^\d+$/u.test(rawPort) || port < 1 || port > 65_535) {
      setValidation('Enter a port between 1 and 65535.');
      return;
    }
    if (!title || !path) {
      setValidation('Enter a title and folder.');
      return;
    }
    if (!checkoutPath.startsWith('/')) {
      setValidation('Enter the full checkout path on the server, starting with /.');
      return;
    }

    submitting.current = true;
    mutation.mutate({
      input: {
        title,
        ...(owner && { ownerId: owner.id }),
        repo: { ...repo, path },
        daemon: { port, checkoutPath },
        visibility,
        repoVisibility,
      },
      ownerLabel,
      userId: currentUser.id,
    });
  }

  if (mutation.isSuccess) {
    const path = gamePath(mutation.data.slug);
    return (
      <SettingsPage title="Imported" back="/admin" layout="admin-tool">
        <ImportResult
          game={mutation.data}
          path={path}
          folder={mutation.variables.input.repo.path}
          owner={mutation.variables.ownerLabel}
        />
        <GlassButton block tone="go" rim="tone" onClick={() => navigate(path)}>
          Open game
        </GlassButton>
        <GlassButton
          block
          tone="ghost"
          rim="tone"
          onClick={() => {
            mutation.reset();
            setChosenOwner(null);
            setVisibility('listed');
            setRepoVisibility('private');
          }}
        >
          Import another
        </GlassButton>
      </SettingsPage>
    );
  }

  if (!formOpened) {
    return (
      <SettingsPage title="Import a game" back="/admin" layout="admin-tool">
        {directoryNeedsSignIn ? (
          <FreshSignIn />
        ) : (
          <p role="status">
            {budget.isPaused || allowedUsers.isPaused
              ? 'Waiting for a connection to load owners…'
              : 'Checking sign-in and loading owners…'}
          </p>
        )}
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Import a game" back="/admin" layout="admin-tool">
      <form className="admin-import-form" onSubmit={submit} aria-busy={mutation.isPending}>
        <GlassField id="admin-import-title" label="Title">
          <GlassInput id="admin-import-title" name="title" maxLength={120} required disabled={mutation.isPending} />
        </GlassField>
        <GlassField id="admin-import-repo" label="Repository">
          <GlassInput
            id="admin-import-repo"
            name="repo"
            placeholder="owner/repository"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={mutation.isPending}
          />
        </GlassField>
        <GlassField id="admin-import-folder" label="Folder">
          <GlassInput
            id="admin-import-folder"
            name="path"
            placeholder="games/my-game"
            maxLength={200}
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={mutation.isPending}
          />
        </GlassField>
        <GlassField id={ownerField} label="Owner" error={ownerError}>
          <GlassSelect
            id={ownerField}
            value={owner?.id ?? ''}
            avatar={{ initial: ownerInitial, tone: ownerTones[owner?.role ?? 'admin'] }}
            aria-invalid={ownerError ? true : undefined}
            aria-describedby={ownerError ? `${ownerField}-error` : undefined}
            disabled={mutation.isPending}
            onChange={(event) => {
              const id = event.currentTarget.value;
              if (ownerError) mutation.reset();
              setChosenOwner(owners.find((candidate) => candidate.id === id) ?? null);
            }}
          >
            <option value="">{currentLabel}</option>
            {owners.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </GlassSelect>
          {budget.isError && !signInRequired && <small role="status">Could not load other owners.</small>}
        </GlassField>
        <div className="admin-import-daemon">
          <GlassField id="admin-import-port" label="Port">
            <GlassInput
              id="admin-import-port"
              name="port"
              inputMode="numeric"
              maxLength={5}
              required
              disabled={mutation.isPending}
            />
          </GlassField>
          <GlassField id="admin-import-checkout" label="Checkout">
            <GlassInput
              id="admin-import-checkout"
              name="checkout"
              placeholder="/path/to/checkout"
              maxLength={4096}
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={mutation.isPending}
            />
          </GlassField>
        </div>
        <div className="admin-import-visibility">
          <span aria-hidden="true">Game</span>
          <GlassSegmented
            label="Game"
            rim="glass"
            options={gameOptions}
            value={visibility}
            onValueChange={(value) => setVisibility(value === 'listed' ? 'listed' : 'private')}
            disabled={mutation.isPending}
          />
        </div>
        <div className="admin-import-visibility">
          <span aria-hidden="true">Repo</span>
          <GlassSegmented
            label="Repo"
            rim="glass"
            options={repoOptions}
            value={repoVisibility}
            onValueChange={(value) => setRepoVisibility(value === 'public' ? 'public' : 'private')}
            disabled={mutation.isPending}
          />
        </div>
        {accountChanged ? (
          <AdminError errors={[mutation.error]} />
        ) : signInRequired ? (
          <div role="alert">
            <FreshSignIn />
          </div>
        ) : (
          error && (
            <p className="admin-import-error" role="alert">
              {error}
            </p>
          )
        )}
        <GlassButton
          className="admin-import-submit"
          type="submit"
          block
          tone="go"
          rim="tone"
          disabled={!currentUser || mutation.isPending || signInRequired || accountChanged}
        >
          {mutation.isPending ? 'Importing…' : 'Import'}
        </GlassButton>
      </form>
    </SettingsPage>
  );
}

function ImportResult({
  game,
  path,
  folder,
  owner,
}: {
  game: AdminImportGameResult;
  path: string;
  folder: string;
  owner: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const facts = [
    ['Link', path],
    ['Repository', game.daemon.repo],
    ['Folder', folder],
    ['Daemon', `Port ${game.daemon.port} · ${game.daemon.checkoutPath}`],
    ['Owner', owner],
  ] as const;
  return (
    <GlassPane className="admin-import-result">
      <GlassStatus tone="done" emblem aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="30"
          height="30"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </GlassStatus>
      <h2 ref={heading} tabIndex={-1}>
        {game.title}
      </h2>
      <dl>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd title={value}>{value}</dd>
          </div>
        ))}
      </dl>
    </GlassPane>
  );
}
