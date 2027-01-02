import { createElement, useLayoutEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import { defineComposer, type AiurComposer as ComposerElement, type ComposerErrorDetail } from '@aiur/conversation';

import { GlassAssetChip, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { useEditorSize } from '../editor/shell/size';
import { readChatAssets, stageChatAssets, useChatAssets } from './asset-draft';
import { ComposerAssetTags } from './ComposerAssetTags';
import { ComposerAssetDrawer, type ComposerAssetGame } from './ComposerAssetDrawer';
import { startPointing, stopPointing, unpoint, usePointing } from '../editor/point/point-store';
import { removeContextPart, useContextChips, usePointOffer } from './context-draft';
import { useCatalogueOpen } from '../editor/place/catalogue-open';
import { useKeptMessage } from './message-draft';

const slotStyles = `
  slot[name='asset-tags'] { display:contents; }
  slot[name='asset-send'] { display:none; }
  slot[name='asset-point'] { display:contents; }
  :host([data-asset-tags]:not([disabled], [data-recording], [data-voice-live], [data-live-call])) .send:disabled { display:none; }
  :host([data-asset-tags]:not([disabled], [data-recording], [data-voice-live], [data-live-call])) .send:disabled + slot[name='asset-send'] { display:contents; }
  ::slotted([slot='asset-send']) { order:5; }
`;

export function ComposerAssetInput({
  composer,
  placeholder,
  draftOnly,
  attachmentsEnabled,
  sendDisabled,
  draftKey,
  game,
}: {
  composer: RefObject<ComposerElement | null>;
  placeholder: string;
  draftOnly: boolean;
  attachmentsEnabled: boolean;
  sendDisabled: boolean;
  draftKey: string;
  game?: ComposerAssetGame;
}) {
  const assets = useChatAssets(draftKey);
  /* A selected thing that is attached too shows once. */
  const chips = useContextChips(draftKey).filter(({ asset }) => !assets.some(({ id }) => id === asset));
  useKeptMessage(composer);
  useFittedHeight(composer);
  const [open, setOpen] = useState(false);
  const [sendingTagsOnly, setSendingTagsOnly] = useState(false);
  const point = usePointOffer(draftKey);
  const pointing = usePointing((state) => state.on);

  useLayoutEffect(() => {
    defineComposer();
    const element = composer.current;
    if (!element?.shadowRoot || draftOnly) return;
    const shadow = element.shadowRoot;
    // Project the host controls into the pinned upstream composer without forking its attachment implementation.
    const style = document.createElement('style');
    style.textContent = slotStyles;
    const tags = document.createElement('slot');
    tags.name = 'asset-tags';
    shadow.querySelector('[part="attachments"]')?.before(tags);
    const send = document.createElement('slot');
    send.name = 'asset-send';
    shadow.querySelector('[part="send"]')?.after(send);
    const pointSlot = document.createElement('slot');
    pointSlot.name = 'asset-point';
    // A call's close stands where attach does, and the point button follows either: [+][point], or [x][point] in a call
    // (editor-chat-shows). Close is hidden outside a call.
    const close = shadow.querySelector('[part="cancel"]');
    if (close) shadow.querySelector('[part="attach"]')?.after(close, pointSlot);
    shadow.append(style);

    const attach = shadow.querySelector<HTMLButtonElement>('[part="attach"]');
    attach?.setAttribute('aria-haspopup', 'dialog');
    attach?.setAttribute('aria-label', 'Add assets');
    // The asset drawer can tag catalogue assets before the conversation accepts file uploads.
    const showAssetPicker = () => {
      if (attach?.hidden && !element.hasAttribute('data-recording')) attach.hidden = false;
    };
    const observer = !attachmentsEnabled && attach ? new MutationObserver(showAssetPicker) : undefined;
    if (observer && attach) {
      observer.observe(attach, { attributes: true, attributeFilter: ['hidden'] });
      observer.observe(element, { attributes: true, attributeFilter: ['data-recording'] });
      showAssetPicker();
    }
    const openDrawer = (event: MouseEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      /* In the editor the catalogue is the panel beside the game (#5150). */
      const { ready, show } = useCatalogueOpen.getState();
      if (ready)
        show({
          opener: attach ?? undefined,
          onUpload: attachmentsEnabled
            ? () => shadow.querySelector<HTMLInputElement>('input[type="file"]')?.click()
            : undefined,
        });
      else setOpen(true);
    };
    attach?.addEventListener('click', openDrawer, true);
    return () => {
      observer?.disconnect();
      attach?.removeEventListener('click', openDrawer, true);
      attach?.removeAttribute('aria-haspopup');
      attach?.setAttribute('aria-label', 'Attach files');
      style.remove();
      tags.remove();
      send.remove();
      pointSlot.remove();
    };
  }, [composer, draftOnly, attachmentsEnabled]);

  const sendTagsOnly = async () => {
    const element = composer.current;
    if (sendDisabled || !element?.onSend || !canSendOnlyTags(element) || !readChatAssets(draftKey).length) return;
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
      sendDisabled ||
      !assets.length ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      /* A tag's review lies over the page, and its note bubbles here too. */
      !event.currentTarget.contains(event.target as Node) ||
      !(event.nativeEvent.composedPath()[0] instanceof HTMLTextAreaElement) ||
      !element ||
      !canSendOnlyTags(element)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    void sendTagsOnly();
  };

  /* The same pieces never show twice: the tags wait while the catalogue is open (#5150). */
  const choosing = useCatalogueOpen((catalogue) => catalogue.open);
  const showTags = !choosing && assets.length > 0 && !draftOnly;
  const computer = useEditorSize() === 'desktop';
  const showContext = chips.length > 0 && !draftOnly;
  return (
    <>
      {createElement(
        'aiur-composer',
        {
          ref: composer,
          placeholder,
          'data-asset-tags': showTags ? '' : undefined,
          'data-send-disabled': sendDisabled ? '' : undefined,
          onKeyDownCapture: sendTagsOnEnter,
        },
        (showTags || showContext) && (
          <div className="composer-asset-tags" slot="asset-tags">
            {showContext && (
              <div role="group" aria-label="From the editor">
                {chips.map(({ part, label, image, no }) => (
                  <GlassAssetChip
                    key={`${part}${no ?? ''}`}
                    label={label}
                    image={image}
                    no={no}
                    view={part === 'picture'}
                    onRemove={() => (part === 'pointed' ? unpoint(no) : removeContextPart(draftKey, part))}
                  />
                ))}
              </div>
            )}
            {showTags && <ComposerAssetTags draftKey={draftKey} assets={assets} />}
          </div>
        ),
        /* Not on a phone: the creator, 2027-01-02, "i have no idea what the hand icon is in the message, remove it". */
        point && !draftOnly && (computer || pointing) && (
          <GlassOrb
            slot="asset-point"
            className="composer-point"
            aria-label="Point at something"
            pressed={pointing}
            size="sm"
            onClick={() => (pointing ? stopPointing() : startPointing(point.hold))}
          >
            <Icon name="point" size={20} />
          </GlassOrb>
        ),
        showTags && (
          <GlassOrb
            slot="asset-send"
            aria-label="Send tagged assets"
            size="sm"
            tone="info"
            disabled={sendingTagsOnly || sendDisabled}
            onClick={() => void sendTagsOnly()}
          >
            <Icon name="arrowUp" />
          </GlassOrb>
        ),
      )}
      {open && !draftOnly && (
        <ComposerAssetDrawer
          game={game}
          draftKey={draftKey}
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

/**
 * The composer sizes its text field when the text changes. A field whose width changes (the chat opens, the phone turns)
 * wraps its draft anew, so it is measured again; otherwise the last lines stay cut off until the next key.
 */
function useFittedHeight(composer: RefObject<ComposerElement | null>) {
  useLayoutEffect(() => {
    defineComposer();
    const input = composer.current?.shadowRoot?.querySelector('textarea');
    if (!input || typeof ResizeObserver === 'undefined') return;
    let width = input.clientWidth;
    const resize = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      input.style.height = 'auto';
      if (input.scrollHeight) input.style.height = `${input.scrollHeight}px`;
    });
    resize.observe(input);
    return () => resize.disconnect();
  }, [composer]);
}

function canSendOnlyTags(element: ComposerElement): boolean {
  return (
    !element.disabled &&
    !element.value.trim() &&
    !element.attachments.length &&
    !element.hasAttribute('data-recording') &&
    !element.hasAttribute('data-voice-live') &&
    !element.hasAttribute('data-live-call') &&
    !element.shadowRoot?.querySelector('textarea')?.readOnly
  );
}
