import { SupportedGamesCatalog, type SupportedGame } from '@ogm/contracts/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { StudioPageHeader } from '../../app/StudioChrome';
import { Icon } from '../../components/Icon';
import {
  GlassButton,
  GlassField,
  GlassInput,
  GlassLoadingRows,
  GlassMenu,
  GlassMenuItem,
  GlassPane,
  GlassRow,
  GlassSelect,
} from '../../components/glass';
import { BugSheet, useBugDraft } from '../../features/bug-report';
import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import './supported-games.css';

export function SupportedGamesEntry() {
  const navigate = useNavigate();
  return (
    <div className="supported-games-entry">
      <GlassButton size="sm" onClick={() => navigate('/all/supported-games')}>
        Supported games
      </GlassButton>
    </div>
  );
}

export function SupportedGamesScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const selectedId = params.get('game');
  const [reporting, setReporting] = useState(false);
  const draft = useBugDraft();
  const root = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocus = useRef<string | null>(null);
  const queryKey = ['supported-games', session?.user.id, session?.session?.id] as const;
  const catalog = useQuery({
    queryKey,
    enabled: Boolean(session?.user.id),
    retry: false,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      try {
        return await withDeadline(signal, async (requestSignal) =>
          SupportedGamesCatalog.parse(await api<unknown>('/supported-games', { signal: requestSignal })),
        );
      } catch (error) {
        if (!signal.aborted && error instanceof ApiError && [401, 403].includes(error.status)) {
          queryClient.setQueryData(queryKey, null);
        }
        throw error;
      }
    },
  });
  const data = catalog.data ?? undefined;
  const selected = data?.games.find((game) => game.id === selectedId);
  const selectedGameId = selected?.id;
  const searchVisible = Boolean(data && !selected && data.games.length);
  const term = query.trim().toLocaleLowerCase();
  const matching = data?.games.filter((game) => game.title.toLocaleLowerCase().includes(term)) ?? [];
  const back = useCallback(() => {
    if (reporting) setReporting(false);
    else if (selectedGameId) {
      if ((location.state as { supportedDetail?: boolean } | null)?.supportedDetail) navigate(-1);
      else
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.delete('game');
            return next;
          },
          { replace: true },
        );
    } else navigate('/all');
  }, [location.state, navigate, reporting, selectedGameId, setParams]);
  useControllerNavigation(root, true, back);
  useEffect(() => {
    if (data && selectedId && !selectedGameId && catalog.isSuccess && catalog.fetchStatus === 'idle') {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('game');
          return next;
        },
        { replace: true },
      );
    }
  }, [catalog.fetchStatus, catalog.isSuccess, data, selectedGameId, selectedId, setParams]);
  useEffect(() => {
    if (!searchVisible && composing.current) {
      composing.current = false;
      setQuery(search);
    }
  }, [search, searchVisible]);
  useLayoutEffect(() => {
    if (selectedGameId) {
      restoreFocus.current = selectedGameId;
      backRef.current?.focus();
    } else if (!selectedId && restoreFocus.current) {
      itemRefs.current.get(restoreFocus.current)?.focus();
      restoreFocus.current = null;
    }
  }, [selectedGameId, selectedId]);

  return (
    <div className="supported-games" ref={root}>
      <StudioPageHeader
        title="Supported games"
        onBack={back}
        backRef={backRef}
        backLabel={reporting ? 'Close report' : selectedGameId ? 'Back to supported games' : 'Back to Games'}
      />
      <div className="supported-games-content">
        {catalog.isPending && !data ? (
          <>
            <Intro />
            <GlassLoadingRows label="Loading supported games…" />
          </>
        ) : !data ? (
          <CatalogError
            loading={catalog.isFetching}
            onRetry={() => void catalog.refetch({ cancelRefetch: false })}
            onReport={() => setReporting(true)}
          />
        ) : (
          <>
            {catalog.isError && (
              <CatalogError
                refresh
                loading={catalog.isFetching}
                onRetry={() => void catalog.refetch({ cancelRefetch: false })}
                onReport={() => setReporting(true)}
              />
            )}
            {selected ? (
              <GameDetail key={selected.id} game={selected} onBackToGames={() => navigate('/all')} />
            ) : (
              <>
                <Intro />
                {data.games.length === 0 ? (
                  <GlassPane className="supported-games-message">
                    <GameIcon />
                    <h2>No supported games yet</h2>
                    <p>Verified games will appear here. Your Games list is separate and stays as it is.</p>
                    <GlassButton size="sm" onClick={() => navigate('/all')}>
                      Back to Games
                    </GlassButton>
                  </GlassPane>
                ) : (
                  <>
                    <GlassInput
                      type="search"
                      aria-label="Search supported games"
                      placeholder="Search supported games"
                      value={search}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        if (!composing.current) setQuery(event.target.value);
                      }}
                      onCompositionStart={() => {
                        composing.current = true;
                      }}
                      onCompositionEnd={(event) => {
                        composing.current = false;
                        setSearch(event.currentTarget.value);
                        setQuery(event.currentTarget.value);
                      }}
                    />
                    {matching.length ? (
                      <GlassMenu label="Supported games" layout="list">
                        {matching.map((game) => (
                          <GlassMenuItem
                            key={game.id}
                            ref={(element) => {
                              if (element) itemRefs.current.set(game.id, element);
                              else itemRefs.current.delete(game.id);
                            }}
                            onClick={() => {
                              restoreFocus.current = game.id;
                              const next = new URLSearchParams(params);
                              next.set('game', game.id);
                              setParams(next, { state: { supportedDetail: true } });
                            }}
                          >
                            <GameIcon />
                            <span className="supported-games-list-title">
                              <strong>{game.title}</strong>
                              <span>{game.description}</span>
                            </span>
                            <Icon name="caretRight" />
                          </GlassMenuItem>
                        ))}
                      </GlassMenu>
                    ) : (
                      <GlassPane className="supported-games-message">
                        <h2>No games match “{query.trim()}”</h2>
                        <p>Try another search.</p>
                        <GlassButton
                          size="sm"
                          onClick={() => {
                            setSearch('');
                            setQuery('');
                            root.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
                          }}
                        >
                          Clear search
                        </GlassButton>
                      </GlassPane>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {reporting && (
          <GlassPane className="supported-games-message">
            <BugSheet draft={draft} close={() => setReporting(false)} />
          </GlassPane>
        )}
      </div>
    </div>
  );
}

function CatalogError({
  refresh = false,
  loading,
  onRetry,
  onReport,
}: {
  refresh?: boolean;
  loading: boolean;
  onRetry(): void;
  onReport(): void;
}) {
  return (
    <GlassPane className="supported-games-message" role="alert">
      <h2>Could not {refresh ? 'refresh' : 'load'} supported games</h2>
      <p>Check your connection and try again. Your Games list is unchanged.</p>
      <div className="supported-games-actions">
        <GlassButton tone="info" size="sm" disabled={loading} onClick={onRetry}>
          Try again
        </GlassButton>
        <GlassButton size="sm" onClick={onReport}>
          Report a problem
        </GlassButton>
      </div>
    </GlassPane>
  );
}

function Intro() {
  return (
    <div className="supported-games-intro">
      <h2>Find a game to build on</h2>
      <p>Browse games with verified integrations for Open Game Maker.</p>
    </div>
  );
}

function GameIcon() {
  return (
    <svg
      className="supported-games-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M8 10v4M6 12h4M15.5 11h.01M18 13h.01" strokeLinecap="round" />
    </svg>
  );
}

function GameDetail({ game, onBackToGames }: { game: SupportedGame; onBackToGames(): void }) {
  const [version, setVersion] = useState(game.releases[0]!.version);
  const release = game.releases.find((item) => item.version === version) ?? game.releases[0]!;
  useEffect(() => {
    if (!game.releases.some((item) => item.version === version)) setVersion(release.version);
  }, [game.releases, release.version, version]);
  return (
    <>
      <div className="supported-games-detail-heading">
        <GameIcon />
        <h2>{game.title}</h2>
      </div>
      <p>{game.description}</p>
      <GlassField id="supported-release" label="Supported release">
        <GlassSelect
          id="supported-release"
          value={release.version}
          onChange={(event) => setVersion(event.target.value)}
        >
          {game.releases.map((item) => (
            <option key={item.version} value={item.version}>
              {item.version}
            </option>
          ))}
        </GlassSelect>
      </GlassField>
      <div className="supported-games-columns">
        <section>
          <h3>Compatibility</h3>
          <Fact label="Devices">{release.compatibility.devices.join(', ')}</Fact>
          <Fact label="Controls">{release.compatibility.controls.join(', ')}</Fact>
          <Fact label="Saves">{release.compatibility.saves}</Fact>
          <Fact label="Editing">{release.compatibility.editor}</Fact>
          <Fact label="Limitations">{release.compatibility.limitations.join(', ') || 'None listed'}</Fact>
        </section>
        <section>
          <h3>Source and licence</h3>
          <Fact label="Upstream">
            <a href={release.upstream.repository}>{release.upstream.version}</a>
          </Fact>
          <Fact label="Licence">
            {release.licenses.map((licence) => `${licence.scope}: ${licence.name}`).join(', ')}
          </Fact>
          <Fact label="Shim">{release.shims.map((shim) => `${shim.entry} · ${shim.version}`).join(', ')}</Fact>
          <Fact label="Verification">
            <a href={release.verification.evidence}>Verification · {release.verification.date}</a>
          </Fact>
        </section>
      </div>
      <GlassPane className="supported-games-message">
        <h3>Adding a game</h3>
        <p>An operator reviews and imports the release, then registers the game for your instance.</p>
        <GlassButton size="sm" onClick={onBackToGames}>
          Back to Games
        </GlassButton>
      </GlassPane>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <GlassRow>
      <span className="supported-games-fact-label">{label}</span>
      <span className="supported-games-fact-value">{children}</span>
    </GlassRow>
  );
}
