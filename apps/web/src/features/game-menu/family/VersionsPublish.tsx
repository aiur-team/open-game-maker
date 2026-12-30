import { useState } from 'react';

import { GlassButton } from '../../../components/glass';
import { PublishFields, usePublishForm } from '../../../routes/game/releases/publish-form';
import { VersionIcon } from './VersionIcon';
import { useStepHead, type StepProps } from './versions-step';

/** docs/design/ux-canvas/project/VersionsPublish.dc.html */
export function VersionsPublish({
  buildId,
  publicRepo,
  ...step
}: StepProps & { buildId: string; publicRepo: boolean }) {
  /* The build that the list on screen is of, also when a newer one arrives meanwhile. */
  const [build] = useState(buildId);
  const form = usePublishForm({ gameId: step.gameId, buildId: build, onPublished: () => step.onDone() });
  useStepHead(step, form.listed === undefined ? 'Publish' : `Publish v${form.listed.version}`, form.busy);
  return (
    <form className="mf-versions-step" onSubmit={form.submit}>
      <PublishFields form={form} publicRepo={publicRepo} />
      {form.error ? (
        <p className="versioning-dialog-error" role="alert">
          {form.error}
        </p>
      ) : null}
      <div className="mf-version-acts">
        <GlassButton material="canvas" tone="go" block type="submit" disabled={!form.ready}>
          <VersionIcon name="publish" />
          {form.busy ? 'Publishing…' : 'Publish'}
        </GlassButton>
      </div>
    </form>
  );
}
