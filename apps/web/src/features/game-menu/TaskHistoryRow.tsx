import { GlassRow, GlassStatus } from '../../components/glass';
import { choiceLabel } from '../worker-builds/decision-choice';
import { TaskThumbnail } from './ReviewThumbnail';
import type { TaskHistoryItem } from './taskHistory';
import type { TaskImage } from './taskImages';

export function TaskHistoryRow({
  item,
  image,
  cover,
}: {
  item: TaskHistoryItem;
  image?: TaskImage;
  cover?: string | null;
}) {
  return (
    <GlassRow className="game-menu-rev studio-task-history">
      <TaskThumbnail image={image?.url} clip={image?.clip ?? false} cover={cover} />
      <span className="game-menu-rev-text">
        <strong className="game-menu-rev-title">{item.title}</strong>
        {item.choice && (
          <GlassStatus tone="done" title={choiceLabel(item.choice)}>
            {choiceLabel(item.choice)}
          </GlassStatus>
        )}
        {item.summary && <span className="game-menu-rev-sub">{item.summary}</span>}
      </span>
    </GlassRow>
  );
}
