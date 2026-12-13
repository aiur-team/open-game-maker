import { createElement, useLayoutEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { defineComposer, type AiurComposer as ComposerElement, type ComposerErrorDetail } from '@aiur/conversation';

import { GlassAssetChip, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { readChatAssets, removeChatAssets, stageChatAssets, useChatAssets } from './asset-draft';
import { ComposerAssetDrawer, type ComposerAssetGame } from './ComposerAssetDrawer';

const slotStyles = `
  slot[name='asset-tags'] { display:contents; }
  slot[name='asset-send'] { display:none; }
  :host([data-asset-tags]:not([disabled], [data-recording], [data-voice-starting], [data-voice-live])) .send:disabled { display:none; }
  :host([data-asset-tags]:not([disabled], [data-recording], [data-voice-starting], [data-voice-live])) textarea:not([readonly]) ~ .send:disabled + slot[name='asset-send'] { display:contents; }
  ::slotted([slot='asset-send']) { order:5; }
`;

export function ComposerAssetInput({
  composer,
  sending,
  placeholder,
  draftOnly,
  attachmentsEnabled,
  draftKey,
  game,
  editorSheet,
  children,
}: {
  composer: RefObject<ComposerElement | null>;
  sending: RefObject<boolean>;
  placeholder: string;
  draftOnly: boolean;
  attachmentsEnabled: boolean;
  draftKey: string;
  game?: ComposerAssetGame;
  editorSheet?: boolean;
  children?: ReactNode;
}) {
  const assets = useChatAssets(draftKey);
  const [open, setOpen] = useState(false);
  const [sendingTagsOnly, setSendingTagsOnly] = useState(false);

  useLayoutEffect(() => {
    defineComposer();
    const shadow = composer.current?.shadowRoot;
    if (!shadow || draftOnly) return;
    // Project the host controls into the pinned upstream composer without forking its attachment implementation.
    const style = document.createElement('style');
    style.textContent = slotStyles;
    const tags = document.createElement('slot');
    tags.name = 'asset-tags';
    shadow.querySelector('[part="attachments"]')?.before(tags);
    const send = document.createElement('slot');
    send.name = 'asset-send';
    shadow.querySelector('[part="send"]')?.after(send);
    shadow.append(style);

    const attach = shadow.querySelector<HTMLButtonElement>('[part="attach"]');
    attach?.setAttribute('aria-haspopup', 'dialog');
    attach?.setAttribute('aria-label', 'Add assets');
    const openDrawer = (event: MouseEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true);
    };
    attach?.addEventListener('click', openDrawer, true);
    return () => {
      attach?.removeEventListener('click', openDrawer, true);
      attach?.removeAttribute('aria-haspopup');
      attach?.setAttribute('aria-label', 'Attach files');
      style.remove();
      tags.remove();
      send.remove();
    };
  }, [composer, draftOnly]);

  const sendTagsOnly = async () => {
    const element = composer.current;
    if (!element?.onSend || !canSendOnlyTags(element) || sending.current || !readChatAssets(draftKey).length) return;
    // The upstream composer accepts text and files. Add the host's asset-only send through the same adapter.
    setSendingTagsOnly(true);
    try {
      await element.onSend('', []);
    } catch (error) {
      element.dispatchEvent(
        new CustomEvent<ComposerErrorDetail>('aiur-composer-error', { detail: { action: 'send', error } }),
      );
    } finally {
      setSendingTagsOnly(false);
    }
  };

  const sendTagsOnEnter = (event: KeyboardEvent<HTMLElement>) => {
    const element = composer.current;
    if (
      draftOnly ||
      !assets.length ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !(event.nativeEvent.composedPath()[0] instanceof HTMLTextAreaElement) ||
      !element ||
      !canSendOnlyTags(element)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    void sendTagsOnly();
  };

  const showTags = assets.length > 0 && !draftOnly;
  return (
    <>
      {createElement(
        'aiur-composer',
        {
          ref: composer,
          placeholder,
          'data-asset-tags': showTags ? '' : undefined,
          'data-editor-sheet': editorSheet ? '' : undefined,
          onKeyDownCapture: sendTagsOnEnter,
        },
        children,
        showTags && (
          <div className="composer-asset-tags" slot="asset-tags" aria-label="Tagged assets">
            {assets.map((asset) => (
              <GlassAssetChip
                key={asset.id}
                label={asset.name}
                image={asset.image}
                onRemove={() => removeChatAssets(draftKey, [asset])}
              />
            ))}
          </div>
        ),
        showTags && (
          <GlassOrb
            slot="asset-send"
            aria-label="Send tagged assets"
            size="sm"
            tone="info"
            disabled={sendingTagsOnly}
            onClick={() => void sendTagsOnly()}
          >
            <Icon name="send" />
          </GlassOrb>
        ),
      )}
      {open && !draftOnly && (
        <ComposerAssetDrawer
          game={game}
          onAttach={(items) => {
            stageChatAssets(draftKey, items);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
          onUpload={
            attachmentsEnabled
              ? () => {
                  composer.current?.shadowRoot?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
                  setOpen(false);
                }
              : undefined
          }
        />
      )}
    </>
  );
}

function canSendOnlyTags(element: ComposerElement): boolean {
  return (
    !element.disabled &&
    !element.value.trim() &&
    !element.attachments.length &&
    !element.shadowRoot?.querySelector('textarea')?.readOnly &&
    !element.hasAttribute('data-recording') &&
    !element.hasAttribute('data-voice-starting') &&
    !element.hasAttribute('data-voice-live')
  );
}
