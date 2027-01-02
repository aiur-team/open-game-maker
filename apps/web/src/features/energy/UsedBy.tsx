import { useState } from 'react';

import type { ResourceGame, ResourceShare, ResourceTask } from '@ogm/contracts/browser';
import { GlassMenuItem, GlassProgress, GlassRow, GlassUserChevron, userInitial } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { SettingsSheet } from '../../routes/settings/SettingsSheet';
import { useResourceAdminContexts, useResourceContexts } from './api';
import { shareText } from './resource-format';
import { Placeholder, ResourcesError, rowLooks } from './ResourceRows';
import './used-by.css';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const finished = (game: ResourceGame) => game.previous.filter((task) => !task.stopped).length;
const gameText = (game: ResourceGame) =>
  [game.active.length && `${game.active.length} working`, finished(game) && `${finished(game)} finished`]
    .filter(Boolean)
    .join(' · ');
const shareDetail = ({ mineralsPercent, gasPercent }: ResourceShare) =>
  `Minerals ${shareText(mineralsPercent)} · Gas ${shareText(gasPercent)}`;

/** Settings > Budget > Yours: each game's part of what was used, and the tasks that used it. */
export function UsedByGame() {
  const { data, isPending, error } = useResourceContexts();
  const [picked, setPicked] = useState<string>();
  const games = data?.games ?? [];
  const looks = rowLooks(games);
  const game = games.find(({ id }) => id === picked);
  return (
    <section className="settings-section" aria-label="Used this week by game">
      <h2 className="settings-cap">Used this week by game</h2>
      {isPending ? (
        <p role="status">Loading…</p>
      ) : error ? (
        <ResourcesError error={error} />
      ) : (
        <div className="settings-group">
          {games.length === 0 && <GlassRow className="settings-row used-none">No games yet</GlassRow>}
          {games.map((each, index) => (
            <GlassMenuItem key={each.id} className="settings-row" onClick={() => setPicked(each.id)}>
              {each.imageUrl ? (
                <img className="used-picture" {...apiMediaProps(each.imageUrl)} alt="" />
              ) : (
                <span className="used-picture">
                  <Placeholder look={looks[index]} />
                </span>
              )}
              <span className="settings-grow">
                {each.title}
                <small>{gameText(each)}</small>
                <GlassProgress
                  as="span"
                  label={`${each.title}, part of what was used`}
                  tone="minerals"
                  value={each.mineralsPercent ?? 0}
                />
              </span>
              <span className="resource-amount">{shareText(each.mineralsPercent)}</span>
            </GlassMenuItem>
          ))}
        </div>
      )}
      {game && (
        <SettingsSheet title={game.title} detail={shareDetail(game)} onClose={() => setPicked(undefined)}>
          <Tasks title="Working now" tasks={game.active} />
          <Tasks title="Finished" tasks={game.previous} />
        </SettingsSheet>
      )}
    </section>
  );
}

function Tasks({ title, tasks }: { title: string; tasks: ResourceTask[] }) {
  if (!tasks.length) return null;
  return (
    <section className="settings-section" aria-label={title}>
      <h3 className="settings-cap">{title}</h3>
      <div className="settings-group">
        {tasks.map((task) => (
          <Share key={task.id} name={task.title} detail={task.detail} share={task} />
        ))}
      </div>
    </section>
  );
}

function Share({ name, detail, share }: { name: string; detail?: string; share: ResourceShare }) {
  return (
    <GlassRow className="settings-row">
      <span className="settings-grow">
        {name}
        <small>{[detail, shareDetail(share)].filter(Boolean).join(' · ')}</small>
      </span>
    </GlassRow>
  );
}

/** Settings > Budget > Everyone: each person's part of what was used, and their games. */
export function UsedByPerson() {
  const { data, isPending, error } = useResourceAdminContexts();
  const [picked, setPicked] = useState<string>();
  const players = data?.players ?? [];
  const player = players.find(({ id }) => id === picked);
  return (
    <section className="settings-section" aria-label="Used this week by person">
      <h2 className="settings-cap">Used this week by person</h2>
      {isPending ? (
        <p role="status">Loading…</p>
      ) : error ? (
        <ResourcesError error={error} />
      ) : (
        <div className="settings-group">
          {players.length === 0 && <GlassRow className="settings-row used-none">Nothing used yet</GlassRow>}
          {players.map((each) => {
            const tasks = each.games.reduce((sum, { active, previous }) => sum + active.length + previous.length, 0);
            return (
              <GlassMenuItem key={each.id} className="settings-row" onClick={() => setPicked(each.id)}>
                <span className="ogm-user-avatar" data-role="maker" aria-hidden="true">
                  {userInitial(each.name)}
                </span>
                <span className="settings-grow">
                  {each.name}
                  <small>{`${count(each.games.length, 'game')} · ${count(tasks, 'task')}`}</small>
                </span>
                <span className="resource-amount">{shareText(each.mineralsPercent)}</span>
                <GlassUserChevron />
              </GlassMenuItem>
            );
          })}
        </div>
      )}
      {player && (
        <SettingsSheet title={player.name} detail={shareDetail(player)} onClose={() => setPicked(undefined)}>
          <div className="settings-group">
            {player.games.map((game) => (
              <Share key={game.id} name={game.title} detail={gameText(game)} share={game} />
            ))}
          </div>
        </SettingsSheet>
      )}
    </section>
  );
}
