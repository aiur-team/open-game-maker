import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { GlassButton, GlassMenu, GlassMenuItem, GlassPane, GlassSegmented } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { ApiError } from '../../lib/api/client';
import kit from '../glass-kit.module.css';
import { SettingsPage } from '../settings/SettingsPage';
import { AdminError, isTransientAdminError } from './AdminError';
import { adminKeys, markAdminMailOpened, useAdminMail, useAdminMailMessage } from './api';
import type { AdminMailMessage } from './types';
import './admin-mail.css';

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const calendar = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dated = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function isMessageAccessDenied(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function MailTime({ value, short = false }: { value: string; short?: boolean }) {
  const date = new Date(value);
  const now = new Date();
  const daysAgo = (localDay(now) - localDay(date)) / 86_400_000;
  const fullDate = `${dated.format(date)}, ${clock.format(date)}`;
  let display = fullDate;
  if (short) {
    if (daysAgo === 0) display = clock.format(date);
    else if (daysAgo === 1) display = 'Yesterday';
    else if (daysAgo > 1 && daysAgo < 7) display = weekday.format(date);
    else display = calendar.format(date);
  } else if (daysAgo === 0) {
    display = `Today, ${clock.format(date)}`;
  }
  return (
    <time dateTime={value} title={fullDate}>
      {display}
    </time>
  );
}

function MailRow({ message, opened, onOpen }: { message: AdminMailMessage; opened: boolean; onOpen(): void }) {
  return (
    <GlassMenuItem className="admin-mail-row" onClick={onOpen}>
      <span className="admin-mail-envelope" aria-hidden="true">
        <Icon name="mail" />
      </span>
      <span className="admin-mail-row-content">
        <span className="admin-mail-subject" data-unopened={!opened || undefined}>
          {message.subject}
        </span>
        <small>{message.to}</small>
      </span>
      <span className="admin-mail-row-meta">
        <MailTime value={message.createdAt} short />
        {opened ? (
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            role="img"
            aria-label="Opened"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : (
          <span className="admin-mail-unopened" role="img" aria-label="Unopened" />
        )}
      </span>
    </GlassMenuItem>
  );
}

function MailMessage({
  message,
  opened,
  onConfirmed,
  onMarked,
}: {
  message: AdminMailMessage;
  opened: boolean;
  onConfirmed(id: string): void;
  onMarked(): void;
}) {
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const mark = useMutation({
    mutationFn: markAdminMailOpened,
    networkMode: 'always',
    onSuccess: async (_, id) => {
      onConfirmed(id);
      const list = { queryKey: adminKeys.mail() };
      const detail = { queryKey: adminKeys.mailMessage(id) };
      await Promise.all([client.cancelQueries(list), client.cancelQueries(detail)]);
      void client.invalidateQueries(list);
      void client.invalidateQueries(detail);
    },
    onError: (error, id) => {
      if (!isMessageAccessDenied(error)) return;
      void client.resetQueries({ queryKey: adminKeys.mail() });
      void client.resetQueries({ queryKey: adminKeys.mailMessage(id) });
    },
  });
  if (isMessageAccessDenied(mark.error)) return <p role="alert">This message is no longer available.</p>;

  return (
    <>
      <GlassPane className="admin-mail-message">
        <h2 ref={heading} tabIndex={-1}>
          {message.subject}
        </h2>
        <dl className="admin-mail-details">
          <dt>To</dt>
          <dd>{message.to}</dd>
          <dt>Sent</dt>
          <dd>
            <MailTime value={message.createdAt} />
          </dd>
          <dt>Opened</dt>
          <dd>{message.openedAt ? <MailTime value={message.openedAt} /> : opened ? 'Time unavailable' : 'Not yet'}</dd>
        </dl>
        <div className="admin-mail-text">{message.text}</div>
      </GlassPane>
      {mark.isError && <p role="alert">Could not mark this message opened. Try again.</p>}
      {!opened && (
        <GlassButton
          block
          labelStyle="body"
          disabled={mark.isPending}
          onClick={() => mark.mutate(message.id, { onSuccess: onMarked })}
        >
          {mark.isPending ? 'Marking opened…' : 'Mark opened'}
        </GlassButton>
      )}
    </>
  );
}

export function AdminMail() {
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { messageId } = useParams();
  const [search, setSearch] = useSearchParams();
  const [confirmedOpened, setConfirmedOpened] = useState<ReadonlySet<string>>(() => new Set());
  const unopenedOnly = search.get('unopened') === '1';
  const all = useAdminMail(false, !messageId && !unopenedOnly);
  const unopened = useAdminMail(true, !messageId);
  const detail = useAdminMailMessage(messageId);
  const list = unopenedOnly ? unopened : all;
  const current = messageId ? detail : list;
  // Keep successful writes visible even if a read fails, while preserving the query's access state.
  const unopenedMessages = unopened.data?.mail.filter((row) => !confirmedOpened.has(row.id));
  const count = unopenedMessages?.length;
  const filter = unopenedOnly ? '?unopened=1' : '';
  const backToList = `/admin/mail${filter}`;
  const cameFromList = (location.state as { mailList?: string } | null)?.mailList === backToList;
  const returnToList = useCallback(
    () => (cameFromList ? navigate(-1) : navigate(backToList, { replace: true })),
    [backToList, cameFromList, navigate],
  );
  const messages = (unopenedOnly ? unopenedMessages : all.data?.mail) ?? [];
  const message = detail.data?.message;
  const status = current.error instanceof ApiError ? current.error.status : undefined;
  const accessDenied = status === 401 || status === 403 || (Boolean(messageId) && status === 404);
  const deniedData = useRef(new WeakSet<object>());
  const { data, isSuccess } = current;
  // A transient error after a denial must stay hidden until a read succeeds again.
  useEffect(() => {
    // Detail access can change while the outbox queries are still fresh.
    if (messageId && accessDenied) void client.resetQueries({ queryKey: adminKeys.mail() });
    if (!data) return;
    if (accessDenied) deniedData.current.add(data);
    else if (isSuccess) deniedData.current.delete(data);
  }, [accessDenied, client, data, isSuccess, messageId]);
  const refreshFailed =
    current.isRefetchError && !deniedData.current.has(current.data) && isTransientAdminError(current.error);

  let content: ReactNode;
  if (current.isPending) {
    content = <p role="status">{current.isPaused ? 'Waiting for a connection to load mail…' : 'Loading mail…'}</p>;
  } else if (current.isError && !refreshFailed) {
    if (status === 401 || status === 403) {
      content = <AdminError errors={[current.error]} />;
    } else if (messageId && status === 404) {
      content = <p role="status">This message is no longer available.</p>;
    } else {
      content = (
        <>
          <p role="alert">Could not load mail.</p>
          <GlassButton block onClick={() => void current.refetch()}>
            Try again
          </GlassButton>
        </>
      );
    }
  } else if (messageId) {
    content = message ? (
      <MailMessage
        key={message.id}
        message={message}
        opened={Boolean(message.openedAt) || confirmedOpened.has(message.id)}
        onConfirmed={(id) => setConfirmedOpened((current) => new Set(current).add(id))}
        onMarked={returnToList}
      />
    ) : (
      <p role="status">This message is no longer available.</p>
    );
  } else if (messages.length) {
    content = (
      <GlassMenu label="Outbox" layout="list">
        {messages.map((row) => (
          <MailRow
            key={row.id}
            message={row}
            opened={Boolean(row.openedAt) || confirmedOpened.has(row.id)}
            onOpen={() =>
              navigate(`/admin/mail/${encodeURIComponent(row.id)}${filter}`, { state: { mailList: backToList } })
            }
          />
        ))}
      </GlassMenu>
    );
  } else {
    content = <p role="status">{unopenedOnly ? 'No unopened mail.' : 'No mail.'}</p>;
  }

  return (
    <SettingsPage title="Mail" back={messageId ? returnToList : '/admin'} layout="admin-tool">
      {!messageId && (
        <GlassSegmented
          label="Show"
          rim="glass"
          value={unopenedOnly ? 'unopened' : 'all'}
          options={[
            { value: 'all', label: 'All' },
            {
              value: 'unopened',
              label: (
                <>
                  Unopened{' '}
                  {count !== undefined && !unopened.isError && (
                    <span className={kit.cnt}>{count === 50 ? '50+' : count}</span>
                  )}
                </>
              ),
            },
          ]}
          onValueChange={(value) => {
            const nextUnopened = value === 'unopened';
            if (nextUnopened !== unopenedOnly) setSearch(nextUnopened ? { unopened: '1' } : {});
          }}
        />
      )}
      {content}
      {refreshFailed && (
        <>
          <p role="alert">Could not refresh mail.</p>
          <GlassButton block onClick={() => void current.refetch()}>
            Try again
          </GlassButton>
        </>
      )}
    </SettingsPage>
  );
}
