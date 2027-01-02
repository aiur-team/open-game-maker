import type { MemberBudgetStatus } from '@ogm/contracts';
import { GlassButton } from '../../components/glass';
import { energyRefusalText, limitRefusalText } from '../energy/api';
import { LimitReachedSheet } from '../energy/LimitReached';
import type { SavedRequest } from '../energy/saved-request';
import type { AdmissionResult, SupportedOffer } from '../scope-chat/admit';
import { Offers } from '../scope-chat/Offers';
import { AllowanceStatus } from '../scope-chat/ScopeChat';

type Props = {
  awaitingAdmittedJob: boolean;
  jobReadError: boolean | 'sign_in';
  onRetryJobRead?(): void;
  limit?: SavedRequest;
  editUrl: string;
  closeLimit(): void;
  refusal?: Extract<AdmissionResult, { kind: 'refused' }>;
  waitingForAdmin: boolean;
  budget?: MemberBudgetStatus;
  submitting: boolean;
  choose(offer: SupportedOffer): void;
  retry(): void;
  admissionError: string;
  opening: boolean;
  canRetryOpening: boolean;
};

export function ChatAdmissionStatus({
  awaitingAdmittedJob,
  jobReadError,
  onRetryJobRead,
  limit,
  editUrl,
  closeLimit,
  refusal,
  waitingForAdmin,
  budget,
  submitting,
  choose,
  retry,
  admissionError,
  opening,
  canRetryOpening,
}: Props) {
  return (
    <>
      {awaitingAdmittedJob && (
        <p role={jobReadError ? 'alert' : 'status'}>
          {jobReadError ? 'Could not check current work.' : 'Checking current work…'}
        </p>
      )}
      {jobReadError && onRetryJobRead && (
        <GlassButton size="sm" onClick={onRetryJobRead}>
          Retry
        </GlassButton>
      )}
      {limit && (
        <LimitReachedSheet
          resetsAt={limit.resetsAt}
          request={limit.text}
          remindUrl={editUrl}
          onEditByHand={() => {
            closeLimit();
            if (`${window.location.pathname}${window.location.search}` !== editUrl) window.location.assign(editUrl);
          }}
          onClose={closeLimit}
        />
      )}
      {refusal && !waitingForAdmin && (
        <Offers
          offers={refusal.offers}
          message={energyRefusalText(refusal.window, refusal.resetsAt, refusal.reason) ?? limitRefusalText(refusal)}
          disabled={submitting}
          onChoose={choose}
        />
      )}
      {refusal && waitingForAdmin && (
        <AllowanceStatus budget={budget} fallback={refusal} disabled={submitting} slot="edit" onTry={retry} />
      )}
      {admissionError && (
        <p className="scope-admission-error" role="alert">
          {admissionError}
        </p>
      )}
      {opening &&
        (submitting ? (
          <p role="status">Sending update request…</p>
        ) : canRetryOpening ? (
          <GlassButton size="sm" onClick={retry}>
            Retry
          </GlassButton>
        ) : null)}
    </>
  );
}
