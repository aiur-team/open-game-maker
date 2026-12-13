import type { ComponentPropsWithRef, HTMLAttributes } from 'react';

import { glassActivation } from './activation';
import './glass.css';
import './glass-lists.css';

export function GlassRowList({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={['ogm-glass-row-list', className].filter(Boolean).join(' ')} />;
}

/** An action row uses the same alignment and surface as a read-only row. */
export function GlassRowButton({ className, onClick, type = 'button', ...props }: ComponentPropsWithRef<'button'>) {
  return (
    <button
      {...props}
      type={type}
      onClick={glassActivation(props['aria-disabled'], onClick)}
      className={['ogm-glass-row', 'ogm-glass-row-button', className].filter(Boolean).join(' ')}
    />
  );
}

const markLabels = { pass: 'Passed', fail: 'Failed', skip: 'Not checked' } as const;

export function GlassChecklistMark({ state }: { state: keyof typeof markLabels }) {
  return (
    <span className="ogm-list-check" role="img" aria-label={markLabels[state]} data-state={state}>
      {state !== 'skip' && (
        <svg
          viewBox="0 0 24 24"
          width={state === 'pass' ? 17 : 15}
          height={state === 'pass' ? 17 : 15}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d={state === 'pass' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M7 7l10 10M17 7 7 17'} />
        </svg>
      )}
    </span>
  );
}

type PictureStep = {
  title: string;
  image: string;
  imageAlt: string;
};

export function GlassPictureSteps({
  steps,
  className,
  ...props
}: HTMLAttributes<HTMLOListElement> & { steps: readonly PictureStep[] }) {
  return (
    <ol {...props} className={['ogm-glass-picture-steps', className].filter(Boolean).join(' ')} role="list">
      {steps.map(({ title, image, imageAlt }, index) => (
        <li className="ogm-picture-step" key={title}>
          <span className="ogm-picture-step-media">
            <img src={image} alt={imageAlt} width="132" height="88" />
            <span className="ogm-picture-step-number" aria-hidden="true">
              {index + 1}
            </span>
          </span>
          <span className="ogm-picture-step-title">{title}</span>
        </li>
      ))}
    </ol>
  );
}
