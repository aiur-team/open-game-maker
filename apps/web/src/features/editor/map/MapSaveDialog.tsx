import { useId, useRef, useState } from 'react';
import { SceneIdSchema } from '@ogm/contracts/browser';

import { GlassButton, GlassDialog, GlassField, GlassInput } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';

async function sceneIdForName(name: string): Promise<string> {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (SceneIdSchema.safeParse(slug).success) return slug;

  // Titles can use any script. A stable ID keeps the same collision check for names without a usable slug.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name.normalize('NFC')));
  const suffix = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `scene-${suffix}`;
}

export function MapSaveDialog({
  scene,
  name: savedName,
  dirty,
  onClose,
  onSave,
}: {
  scene: string;
  name?: string;
  dirty: boolean;
  onClose(): void;
  onSave(id: string, name: string): Promise<void>;
}) {
  const id = useId();
  const initialName = savedName ?? scene.replaceAll('-', ' ').trim();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const trimmedName = name.trim();
  const copy = trimmedName !== initialName;
  const canSave = trimmedName.length > 0 && (dirty || copy);

  return (
    <GlassDialog title="Save map" onClose={() => !pending.current && onClose()}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canSave || pending.current) return;
          if (!copy) {
            onClose();
            void onSave(scene, trimmedName).catch(() => pushToast('Map could not be saved. Try again.'));
            return;
          }
          pending.current = true;
          setSaving(true);
          setError(undefined);
          try {
            const sceneId = await sceneIdForName(trimmedName);
            if (scene === sceneId) {
              setError('A scene already uses that name. Choose another name.');
              return;
            }
            await onSave(sceneId, trimmedName);
            onClose();
          } catch (cause) {
            setError(
              cause instanceof ApiError && cause.status === 409
                ? 'A scene already uses that name. Choose another name.'
                : 'Map could not be saved. Try again.',
            );
          } finally {
            pending.current = false;
            setSaving(false);
          }
        }}
      >
        <GlassField id={id} label="Scene name">
          <GlassInput
            id={id}
            value={name}
            maxLength={64}
            disabled={saving}
            aria-invalid={error !== undefined}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </GlassField>
        {error && <p role="alert">{error}</p>}
        <div className="map-save-actions">
          <GlassButton tone="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <GlassButton tone="go" type="submit" disabled={!canSave || saving}>
            Save
          </GlassButton>
        </div>
      </form>
    </GlassDialog>
  );
}
