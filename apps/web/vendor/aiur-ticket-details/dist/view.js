// The ticket dialog of Aiur V0, packages/aiur-ticket-detail at be8676b3 (MIT, Aiur contributors).
// The parts, class names, slots and ways to close follow it. The sections and the rules for actions come from detail.ts and controller.ts.
import { TicketDetailController } from "./controller.js";
const lives = { cover: 'visit', document: 'visit', conversation: 'visit', composer: 'target', actions: 'revision' };
const names = Object.keys(lives);
/** The parts that can change something. They do nothing while the evidence is not the newest one. */
const writing = ['composer', 'actions'];
const sameKey = (a, b) => a.project === b.project && a.repository === b.repository && a.ticket === b.ticket && a.generation === b.generation;
const says = {
    closed: '', ready: '', loading: 'Loading…', denied: 'You have no access to this ticket', missing: 'This ticket was not found',
    stale: 'A newer version exists and is not shown', unavailable: 'The ticket could not be checked',
};
const why = { denied: 'No access', missing: 'Not found', stale: 'Out of date', unavailable: 'Could not be checked', unknown: 'Not known' };
const applies = { currentHead: 'for the current commit', otherHead: 'for another commit', unknown: 'current commit not known' };
function age(ms) {
    if (ms === null)
        return 'time not known';
    const minutes = Math.floor(ms / 60_000);
    return minutes < 1 ? 'less than a minute ago' : minutes < 60 ? minutes + ' min ago' : minutes < 2880 ? Math.floor(minutes / 60) + ' h ago' : Math.floor(minutes / 1440) + ' days ago';
}
/** Every section in words. An answer that is missing says why, and never looks like "nothing". */
function describe(detail) {
    function row(name, section, words) {
        if (!('value' in section))
            return [name, [why[section.status]], ''];
        const lines = words(section.value);
        return [name, lines.length ? lines : ['None'], (section.status === 'historical' ? 'From another opening of this ticket · ' : '') + 'checked ' + age(section.checkedAgoMs)];
    }
    return [
        row('State', detail.lifecycle, ({ state, revision, delivery }) => [state + (delivery === 'confirmed' ? ', delivered' : delivery ? ', delivery not confirmed' : '') + ' · revision ' + revision]),
        row('Pickup', detail.admission, ({ admitted, reason }) => [(admitted ? 'Allowed' : 'Not allowed') + ' · ' + reason]),
        row('Holds', detail.holds, holds => holds.map(hold => (hold.active ? '' : 'Over · ') + { paused: 'Paused', blocked: 'Blocked', waiting: 'Waiting' }[hold.kind] +
            ('reason' in hold ? ' · ' + hold.reason + ' · ends with ' + hold.release : ' · you may not see the reason'))),
        row('Steps', detail.steps, steps => steps.map(({ id, ready, waitsFor }) => id + (ready ? ' · results are there' : waitsFor.length ? ' · waits for ' + waitsFor.map(({ producer, milestone, met }) => milestone + ' from ' + producer + (met === null ? ' (not known)' : '')).join(', ') : ''))),
        row('Worker', detail.attempt, ({ id, worker, outcome }) => [worker + ' · attempt ' + id + ' · ' + (outcome === 'unknown' ? 'outcome not known' : outcome)]),
        row('Owner', detail.claim, ({ state, owner, lastHolder, ageMs }) => [owner ?? { valid: '', expired: 'Nobody · the claim ran out', historical: 'Not known', unknown: 'Not known' }[state] + ' · last ' + lastHolder, 'taken ' + age(ageMs)]),
        row('Pull request', detail.pull, ({ number, head }) => ['#' + number + ' at ' + head]),
        row('Checks', detail.checks, checks => checks.map(({ name, result, head, appliesTo }) => name + ' · ' + result + ' · ' + applies[appliesTo] + ' ' + head)),
        row('Review', detail.review, ({ state, head, appliesTo }) => [{ outstanding: 'Waiting for a review', approved: 'Approved', changesRequested: 'Changes requested' }[state] + ' · ' + applies[appliesTo] + ' ' + head]),
        row('Progress', detail.progress, ({ attempt, text }) => [text, 'attempt ' + attempt]),
        row('Messages', detail.replies, replies => replies.map(({ id, attempt, worker, delivery }) => id + ' to ' + worker + ', attempt ' + attempt + ' · ' + { consumed: 'read', delivered: 'delivered to endpoint', queued: 'waiting', unknown: 'not known if it arrived' }[delivery])),
        row('Attempts', detail.history, ({ attempts, gap }) => [...attempts, ...gap ? ['Some are missing'] : []]),
    ];
}
const styles = `
.aiur-ticket-detail{box-sizing:border-box;width:min(68rem,calc(100vw - 2rem));max-height:calc(100dvh - 2rem);padding:0;color:var(--aiur-ticket-text,CanvasText);background:var(--aiur-ticket-surface,Canvas);border:1px solid var(--aiur-ticket-line,color-mix(in srgb,CanvasText 24%,Canvas));border-radius:var(--aiur-ticket-radius,.75rem)}
.aiur-ticket-detail::backdrop{background:var(--aiur-ticket-backdrop,rgb(0 0 0/55%))}
.aiur-ticket-detail :is([part=header],[part=actions],[part=links]){display:flex;align-items:center;flex-wrap:wrap;gap:.5rem}
.aiur-ticket-detail [part=header]{justify-content:space-between;padding:1rem;border-bottom:1px solid var(--aiur-ticket-line,color-mix(in srgb,CanvasText 24%,Canvas))}
.aiur-ticket-detail :is(h2,h3,h4,p,figure,dl,dd,ol){margin:0;overflow-wrap:anywhere}
.aiur-ticket-detail [part=announcement]{padding:.75rem 1rem 0}
.aiur-ticket-detail :is([part=announcement],[part=sidebar],[part=cover],[part=document],[part=media],[part=conversation],[part=composer],[part=drafts],[part=slot-actions]):empty{display:none}
.aiur-ticket-detail [part=panels]{display:grid;grid-template-columns:minmax(12rem,1fr) minmax(0,2fr)}
.aiur-ticket-detail :is([part=sidebar],[part=main]){display:grid;align-content:start;gap:1rem;padding:1rem}
.aiur-ticket-detail [part=sidebar]{border-inline-end:1px solid var(--aiur-ticket-line,color-mix(in srgb,CanvasText 24%,Canvas))}
.aiur-ticket-detail [part=panels]:has([part=sidebar]:empty){grid-template-columns:minmax(0,1fr)}
.aiur-ticket-detail [part=media]{display:grid;gap:.5rem}
.aiur-ticket-detail dt{font-weight:700}
.aiur-ticket-detail dd{margin-bottom:.6rem}
.aiur-ticket-detail [part=timeline-list]{display:grid;gap:.5rem;margin:.5rem 0;padding-inline-start:1.5rem}
.aiur-ticket-detail :is([part=entry],[part=draft]) p{white-space:pre-wrap}
.aiur-ticket-detail small{display:block}
.aiur-ticket-detail :is(img,video,audio){max-width:100%}
.aiur-ticket-detail [part=media-missing]{padding:1rem;border:1px dashed currentColor;border-radius:.4rem}
.aiur-ticket-detail [aria-disabled=true]{opacity:.55}
@media (max-width:40rem){.aiur-ticket-detail [part=panels]{grid-template-columns:minmax(0,1fr)}.aiur-ticket-detail [part=sidebar]{border-inline-end:0}}
`;
/** A host handler inside a blocked part must not see these. Typing stays possible, so a short read loses no text. */
const effects = ['click', 'submit', 'change', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'keydown'];
let lastId = 0;
/**
 * Add one ticket dialog to a host element. Nothing is read before open.
 * The dialog sends nothing by itself. Every message, approval or change belongs to a host part, and the host checks the right to do it again.
 */
export function mountTicketDetail(root, options) {
    const doc = root.ownerDocument, page = doc.defaultView, now = options.now ?? Date.now;
    function element(tag, part = '', text = '') {
        const node = doc.createElement(tag);
        if (part)
            node.setAttribute('part', part);
        if (text)
            node.textContent = text;
        return node;
    }
    const button = (label, part, press) => {
        const node = element('button', part, label);
        node.type = 'button';
        node.className = 'aiur-button aiur-button--ghost';
        node.addEventListener('click', press);
        return node;
    };
    const dialog = element('dialog', 'dialog'), title = element('h2', 'heading'), meta = element('p', 'status'), links = element('div', 'links'), said = element('p', 'announcement');
    const side = element('aside', 'sidebar'), pictures = element('section', 'media'), drafts = element('section', 'drafts');
    const places = { cover: element('div', 'cover'), document: element('section', 'document'), conversation: element('section', 'conversation'), composer: element('footer', 'composer'), actions: element('div', 'slot-actions') };
    const refreshButton = button('Refresh', 'refresh', () => { refresh(); }), header = element('header', 'header'), heading = element('div', 'title'), actions = element('div', 'actions'), panels = element('div', 'panels'), main = element('div', 'main');
    dialog.className = 'aiur-dialog aiur-ticket-detail';
    title.id = 'aiur-ticket-detail-' + ++lastId;
    title.tabIndex = -1;
    dialog.setAttribute('aria-labelledby', title.id);
    said.setAttribute('role', 'status');
    places.conversation.setAttribute('aria-label', 'Conversation');
    drafts.setAttribute('aria-label', 'Messages that were not sent');
    heading.append(title, meta);
    actions.append(places.actions, links, refreshButton, button('Close', 'close', () => { close(); }));
    header.append(heading, actions);
    main.append(places.document, pictures, places.conversation, drafts, places.composer);
    panels.append(side, main);
    const custom = options.panel, region = element('div', 'panel');
    dialog.append(element('style', '', styles), places.cover, header, said, custom ? region : panels);
    root.append(dialog);
    let visit = null, disposed = false, clock = 0, turn = 0;
    const mounted = new Map(), painted = new WeakMap();
    const focused = () => dialog.getRootNode().activeElement;
    /** Draw a region again only when its content changed. The same button keeps the focus. */
    function paint(region, content, draw) {
        const next = JSON.stringify(content);
        if (painted.get(region) === next)
            return;
        const mine = turn, active = focused(), part = active && region.contains(active) ? active.getAttribute('data-keep') : null;
        // A host can listen to the focus and end the access right there, so the focus leaves before anything is replaced.
        if (active && region.contains(active))
            title.focus({ preventScroll: true });
        if (turn !== mine)
            return;
        painted.set(region, next);
        region.replaceChildren(...draw());
        if (part !== null)
            [...region.querySelectorAll('[data-keep]')].find(node => node.getAttribute('data-keep') === part)?.focus({ preventScroll: true });
    }
    function drop(name) {
        const old = mounted.get(name);
        mounted.delete(name);
        places[name].replaceChildren();
        old?.life.abort();
    }
    /** The host part stops, but the words that the viewer wrote stay readable, with the name of the worker they were for. */
    function keepDraft({ node, target }) {
        const fields = node ? [node, ...node.querySelectorAll('*')].filter(field => field.matches('textarea,input:not([type]),input[type=text],[contenteditable]:not([contenteditable=false])')) : [];
        const words = fields.map(field => 'value' in field ? String(field.value) : field.textContent ?? '').filter(text => text.trim());
        if (!words.length || !target)
            return;
        const kept = element('article', 'draft');
        kept.append(element('h4', '', 'Not sent · written for ' + target.worker + ', attempt ' + target.attempt), ...words.map(text => element('p', '', text)));
        drafts.append(kept);
    }
    const allowed = (state) => state.status === 'ready' && state.revision !== null;
    /** The attempt of now. undefined means that nobody can say, which is not the same as another one. */
    const targetOf = (detail) => detail.attempt.status === 'current' ? { attempt: detail.attempt.value.id, worker: detail.attempt.value.worker } : undefined;
    const sameTarget = (a, b) => a?.attempt === b?.attempt && a?.worker === b?.worker;
    let panel = null;
    function retirePanel() {
        const old = panel;
        if (!old)
            return;
        panel = null;
        region.replaceChildren();
        old.life.abort();
    }
    function fillPanel(state, detail) {
        if (panel || !visit || !custom || state.revision === null)
            return;
        const { revision, live, history } = state, opening = visit;
        const life = new AbortController();
        const mine = { revision, live, life };
        panel = mine;
        const visible = () => panel === mine && visit === opening && !life.signal.aborted && dialog.open && dialog.isConnected;
        try {
            const node = custom({
                key: { ...opening.key }, revision, detail, target: targetOf(detail) ?? null, signal: life.signal,
                live, history, current: () => live && visible(),
                async loadEarlier(source) {
                    if (!visible() || !Object.hasOwn(history, source))
                        return null;
                    await controller.loadEarlier(source);
                    return visible() ? controller.state.history[source] ?? null : null;
                },
            });
            if (visible())
                region.append(node);
        }
        catch {
            if (visible()) {
                region.replaceChildren(element('p', 'panel-error', 'Ticket panel unavailable'));
                life.abort();
            }
        }
    }
    /** Does this part still belong to what is shown? */
    function fits(name, part, state, detail) {
        const life = lives[name], target = targetOf(detail);
        return (life !== 'revision' || part.revision === state.revision) && (life === 'visit' || ((name !== 'composer' || !!target) && sameTarget(part.target, target)));
    }
    /** What the host allows now. An error allows nothing. */
    function granted() {
        try {
            return (visit && options.slots?.({ ...visit.key })) || {};
        }
        catch {
            return {};
        }
    }
    function fill(state, detail, slots, mine) {
        for (const name of names) {
            // A host that hears the end of a part can end the access or change the ticket right there.
            if (turn !== mine)
                return;
            const part = mounted.get(name), give = slots[name];
            if (!give || !detail) {
                // The viewer still sees the ticket, so the own words stay, too.
                if (part && detail && name === 'composer')
                    keepDraft(part);
                if (part)
                    drop(name);
                continue;
            }
            if (!allowed(state))
                continue;
            const target = targetOf(detail);
            if (part && !fits(name, part, state, detail)) {
                // Without a known attempt the message stays where it is, and it stays blocked.
                if (name === 'composer' && !target)
                    continue;
                if (name === 'composer')
                    keepDraft(part);
                drop(name);
                if (turn !== mine)
                    return;
            }
            if (mounted.has(name) || (name === 'composer' && !target))
                continue;
            const life = new AbortController(), next = { node: null, target: target ?? null, revision: state.revision, life };
            mounted.set(name, next);
            const context = { key: { ...visit.key }, revision: next.revision, target: target ? { ...target } : null, detail, signal: life.signal,
                current: () => mounted.get(name) === next && mayAct(name) && sameTarget(next.target, targetOf(controller.detail(now()))) };
            try {
                next.node = give(context) ?? null;
            }
            catch { /* Without this part the evidence is still there. */ }
            // The same is true while it builds one.
            if (turn !== mine || mounted.get(name) !== next)
                return;
            if (next.node)
                places[name].append(next.node);
        }
    }
    /** May this part act now? */
    function mayAct(name) {
        const part = mounted.get(name);
        if (!part)
            return false;
        // Asking the host can end this part's access or replace it.
        const give = granted()[name], { state } = controller, detail = controller.detail(now());
        return !!give && mounted.get(name) === part && !!detail && allowed(state) && fits(name, part, state, detail);
    }
    function safe(href) {
        try {
            const url = new URL(href, doc.baseURI);
            return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
        }
        catch {
            return null;
        }
    }
    /** The card can come from JSON, so its kind never becomes the name of an element. */
    function mediaElement(kind) {
        if (kind === 'image')
            return element('img', 'image');
        if (kind === 'video')
            return element('video', 'video');
        if (kind === 'audio')
            return element('audio', 'audio');
    }
    function picture({ kind, label, src }) {
        const figure = element('figure', 'media-item'), from = typeof src === 'string' && /^(?:blob|data):/.test(src) ? src : '', node = from && mediaElement(kind), missing = () => element('p', 'media-missing', label + ' · not available here');
        if (!node) {
            figure.append(missing());
            return figure;
        }
        if ('alt' in node) {
            node.alt = label;
            node.loading = 'lazy';
        }
        else {
            node.controls = true;
            node.preload = 'none';
            node.setAttribute('aria-label', label);
        }
        node.addEventListener('error', () => { figure.replaceChildren(missing()); }, { once: true });
        node.src = from;
        figure.append(node, element('figcaption', 'media-caption', label));
        return figure;
    }
    function past(source, { entries, cursor, gap }, present) {
        const part = element('section', 'timeline');
        part.setAttribute('aria-label', 'History: ' + source);
        part.append(element('h3', 'region-heading', source));
        if (gap)
            part.append(element('p', 'gap', 'Something is missing here'));
        if (cursor) {
            const earlier = button('Load earlier', 'earlier', () => { void controller.loadEarlier(source); });
            earlier.setAttribute('data-keep', 'earlier ' + source);
            part.append(earlier);
        }
        // Neighbours of one attempt share a heading, so the order in time stays.
        const groups = [];
        for (const entry of entries)
            if (groups.at(-1)?.[0].attempt === entry.attempt)
                groups.at(-1).push(entry);
            else
                groups.push([entry]);
        for (const group of groups) {
            const { attempt } = group[0], list = element('ol', 'timeline-list');
            list.append(...group.map(({ atMs, text }) => {
                const item = element('li', 'entry'), time = element('small', 'timestamp', atMs === null ? 'time not known' : new Date(atMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
                item.append(time, element('p', '', text));
                return item;
            }));
            part.append(element('h4', '', attempt === null ? 'No attempt' : 'Attempt ' + attempt + (present === undefined || attempt === present ? '' : ' · earlier, read only')), list);
        }
        if (!entries.length)
            part.append(element('p', '', gap ? 'Nothing can be shown' : 'Nothing yet'));
        return part;
    }
    /** False when something newer was drawn before this ended. The host can cause that inside each of its callbacks, and then nothing older may follow. */
    function render(state = controller.state) {
        if (!visit || !dialog.open)
            return false;
        const mine = ++turn;
        const active = focused(), inside = !!active && active !== dialog && dialog.contains(active);
        if (panel && (!allowed(state) || panel.revision !== state.revision || panel.live !== state.live))
            retirePanel();
        if (turn !== mine || !visit)
            return false;
        const detail = custom && !allowed(state) ? null : controller.detail(now());
        let card;
        if (detail)
            try {
                card = options.card?.({ ...visit.key });
            }
            catch { /* The evidence has no title. */ }
        const slots = detail && !custom ? granted() : {};
        if (turn !== mine || !visit)
            return false;
        if (!card || !sameKey(card.key, visit.key))
            card = null;
        const hidden = state.status === 'denied' || state.status === 'missing', name = hidden ? 'Ticket details' : '#' + visit.key.ticket + (card ? ' ' + card.title : '');
        if (title.textContent !== name)
            title.textContent = name;
        meta.textContent = detail ? visit.key.repository + (state.revision === null ? '' : ' · revision ' + state.revision) : '';
        const news = [says[state.status], ...state.status === 'ready' && !state.live ? ['Changes are not shown by themselves'] : []].filter(Boolean).join(' · ');
        if (said.textContent !== news)
            said.textContent = news;
        refreshButton.textContent = state.status === 'ready' || state.status === 'loading' ? 'Refresh' : 'Try again';
        refreshButton.setAttribute('aria-disabled', String(state.status === 'loading'));
        const shown = (card?.links ?? []).flatMap(({ label, href }) => { const url = safe(href); return url ? [{ label, href: url.href }] : []; });
        paint(links, shown, () => shown.map(({ label, href }) => {
            const node = element('a', 'link', label);
            node.href = href;
            node.rel = 'noopener noreferrer';
            node.setAttribute('data-keep', href);
            return node;
        }));
        if (turn !== mine)
            return false;
        if (custom) {
            if (detail)
                fillPanel(state, detail);
            else
                retirePanel();
        }
        else if (!drawBody(state, detail, slots, card, mine))
            return false;
        if (turn !== mine)
            return false;
        // What had the focus is gone. The keyboard stays in the dialog.
        if (inside && visit && dialog.open && (!focused() || !dialog.contains(focused()) || focused() === dialog))
            title.focus({ preventScroll: true });
        return turn === mine;
    }
    function drawBody(state, detail, slots, card, mine) {
        const rows = detail ? describe(detail) : [], history = detail ? Object.entries(state.history) : [], present = detail && targetOf(detail)?.attempt;
        paint(side, [rows, history, present], () => {
            if (!rows.length)
                return [];
            const list = element('dl', 'evidence');
            for (const [name, lines, note] of rows) {
                const value = element('dd');
                value.append(...lines.map(line => element('p', '', line)));
                if (note)
                    value.append(element('small', 'observed', note));
                list.append(element('dt', '', name), value);
            }
            return [list, ...history.map(([source, rows]) => past(source, rows, present ?? undefined))];
        });
        if (turn !== mine)
            return false;
        paint(pictures, card?.media ?? [], () => (card?.media ?? []).map(picture));
        if (!detail)
            drafts.replaceChildren();
        fill(state, detail, slots, mine);
        if (turn !== mine)
            return false;
        for (const name of writing)
            if (mayAct(name))
                places[name].removeAttribute('aria-disabled');
            else
                places[name].setAttribute('aria-disabled', 'true');
        return turn === mine;
    }
    const controller = new TicketDetailController(options.reader, state => {
        if (render(state))
            options.onState?.(state);
    });
    for (const name of writing)
        for (const type of effects)
            places[name].addEventListener(type, event => {
                if (mayAct(name))
                    return;
                event.stopPropagation();
                if (event.type === 'click' || event.type === 'submit')
                    event.preventDefault();
            }, { capture: true });
    dialog.addEventListener('cancel', event => {
        if (event.target !== dialog)
            return;
        event.preventDefault();
        close();
    });
    dialog.addEventListener('close', event => { if (event.target === dialog && !dialog.open)
        close(); });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog)
            return;
        const { left, right, top, bottom } = dialog.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom)
            close();
    });
    function clear() {
        retirePanel();
        for (const name of names)
            drop(name);
        for (const region of [links, side, pictures]) {
            painted.delete(region);
            region.replaceChildren();
        }
        drafts.replaceChildren();
        for (const node of [title, meta, said])
            node.textContent = '';
    }
    /** Close the dialog, forget the ticket and give the focus back to the row. Closing lifts no hold and sends nothing. */
    function close() {
        if (!visit)
            return;
        const { key, back } = visit;
        visit = null;
        turn++;
        page.clearInterval(clock);
        controller.close();
        clear();
        if (dialog.open)
            dialog.close();
        let to = back;
        if (!back.isConnected)
            try {
                to = options.origin?.({ ...key });
            }
            catch {
                to = null;
            }
        to?.focus();
        options.onClose?.({ ...key });
    }
    /** Read the held evidence again. After a denial this is a new request, and nothing old is shown before its answer. */
    function refresh() {
        if (!visit || controller.state.status === 'loading')
            return false;
        return controller.reconnect() || controller.open(visit.key);
    }
    return {
        /** The dialog element, for the skin of the host. */
        dialog,
        /** What is known now. closed when no ticket is selected. */
        get state() { return controller.state; },
        /** Show one ticket. Closing returns the focus to returnFocus. False for a key without a full identity, a removed host or a disposed dialog. */
        open(key, returnFocus) {
            if (disposed || !root.isConnected || ![key.project, key.repository, key.ticket, key.generation].every(part => typeof part === 'string' && part.trim()))
                return false;
            const { project, repository, ticket, generation } = key;
            // Ending a slot can synchronously report a lost stream. Retire its opening before exposing the next key.
            const opening = ++turn;
            visit = null;
            page.clearInterval(clock);
            controller.close();
            if (disposed || turn !== opening)
                return false;
            clear();
            if (disposed || turn !== opening)
                return false;
            const mine = visit = { key: { project, repository, ticket, generation }, back: returnFocus };
            if (!dialog.open)
                dialog.showModal();
            title.focus({ preventScroll: true });
            if (visit !== mine)
                return false;
            // A claim can run out and an age grows without any change.
            clock = page.setInterval(() => { render(); }, 10_000);
            controller.open(mine.key);
            return visit === mine;
        },
        /** Load what came before in one source. True only when it was added. */
        loadEarlier: (source) => controller.loadEarlier(source),
        refresh, close,
        /** Close and remove the dialog. Late answers and calls do nothing. */
        dispose() {
            disposed = true;
            close();
            dialog.remove();
        },
    };
}
