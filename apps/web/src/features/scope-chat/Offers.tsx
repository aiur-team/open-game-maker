import { GlassButton } from '../../components/glass';
import type { SupportedOffer } from './admit';

const LABELS: Record<SupportedOffer, string> = {
  queue: 'Queue for the reset',
  ask_admin: 'Ask an admin',
};

export function Offers({
  offers,
  message,
  disabled = false,
  onChoose,
}: {
  offers: SupportedOffer[];
  message?: string;
  disabled?: boolean;
  onChoose(offer: SupportedOffer): void;
}) {
  return (
    <section className="scope-offers" aria-label="Build options">
      {message ? <p role="alert">{message}</p> : null}
      {offers.map((offer) => (
        <GlassButton disabled={disabled} key={offer} onClick={() => onChoose(offer)}>
          {LABELS[offer]}
        </GlassButton>
      ))}
    </section>
  );
}
