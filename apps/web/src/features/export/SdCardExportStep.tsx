import type { Ref } from 'react';

import { GlassButton, GlassChecklistMark, GlassProgress, GlassRow, GlassRowList } from '../../components/glass';
import type { SdCardStage } from './useSdCardExport';

export function SdCardExportStep({
  stage,
  firmwareName,
  primaryRef,
  onContinue,
  onCancel,
  onDone,
  onReport,
}: {
  stage: SdCardStage;
  firmwareName?: string;
  primaryRef: Ref<HTMLButtonElement>;
  onContinue(): void;
  onCancel(): void;
  onDone(): void;
  onReport?(): void;
}) {
  if (stage.step === 'writing') {
    return (
      <div className="handheld-export-body">
        <div className="handheld-export-progress" role="status">
          <p>Writing to the card</p>
          <GlassProgress label="Writing to the card" value={stage.progress} tone="done" />
        </div>
      </div>
    );
  }
  if (stage.step === 'confirm' || stage.step === 'error') {
    const failed = stage.step === 'error';
    const confirmation = firmwareName ? `This card runs ${firmwareName}` : 'This doesn’t look like a handheld card';
    return (
      <>
        <div className="handheld-export-body">
          <p role="alert">{failed ? stage.message : confirmation}</p>
        </div>
        <div className="handheld-export-footer">
          <GlassButton ref={primaryRef} tone="go" block onClick={onContinue}>
            {failed ? 'Try again' : firmwareName ? `Use ${firmwareName}` : 'Write anyway'}
          </GlassButton>
          {failed && onReport && (
            <GlassButton block onClick={onReport}>
              Report a problem
            </GlassButton>
          )}
          <GlassButton block onClick={onCancel}>
            Cancel
          </GlassButton>
        </div>
      </>
    );
  }
  if (stage.step !== 'written') return null;
  const { imported } = stage;
  const importFailed = imported !== undefined && 'message' in imported;
  return (
    <>
      <div className="handheld-export-body" role="status">
        <GlassRowList>
          <GlassRow>
            <GlassChecklistMark state="pass" />
            <span className="ogm-list-title">{stage.updated ? 'Files updated' : 'Already up to date'}</span>
            <span className="ogm-list-value">{stage.written.toLocaleString()}</span>
          </GlassRow>
          <GlassRow>
            <GlassChecklistMark state={importFailed ? 'fail' : 'pass'} />
            <span className="ogm-list-title">Scores read</span>
            <span className="ogm-list-value">
              {importFailed ? 'Unavailable' : (imported?.scores ?? 0).toLocaleString()}
            </span>
          </GlassRow>
        </GlassRowList>
        {importFailed && <p>{imported.message}</p>}
        {stage.pruneFailed && <p>Some older builds could not be removed from the card.</p>}
      </div>
      <div className="handheld-export-footer">
        <GlassButton ref={primaryRef} tone="go" size="lg" block onClick={onDone}>
          Done
        </GlassButton>
      </div>
    </>
  );
}
