import { GlassButton } from '../../../components/glass';
import { VersioningDialog } from '../versions/VersioningDialog';
import { PublishFields, usePublishForm } from './publish-form';

/** Publishes from the game itself, where no Versions window is open. */
export function PublishDialog({
  gameId,
  buildId,
  publicRepo,
  asListed,
  onPublished,
  onClose,
}: {
  gameId: string;
  buildId: string;
  publicRepo: boolean;
  asListed?: boolean;
  onPublished(checking: boolean): void;
  onClose(): void;
}) {
  const form = usePublishForm({ gameId, buildId, asListed, onPublished });
  const title = form.listed === undefined ? 'Publish' : `Publish ${form.listed.version}`;
  return (
    <VersioningDialog title={title} busy={form.busy} error={form.error} onClose={onClose}>
      <form className="versioning-dialog-form" onSubmit={form.submit}>
        <PublishFields form={form} publicRepo={publicRepo} />
        <div className="versioning-dialog-actions">
          <GlassButton disabled={form.busy} onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton tone="go" size="lg" type="submit" disabled={!form.ready}>
            {form.busy ? 'Publishing…' : title}
          </GlassButton>
        </div>
      </form>
    </VersioningDialog>
  );
}
