// Signing in once, on the page: on the device that just approved a new
// one, the offer to sign it in to the member's other dens too, behind the
// local password or the phone's screen lock; and on the new device, what
// the other is signing it in to, with a sign-in filled in for each den it
// couldn't. The service runs the carry; the page shows its lists and
// passes on what the member types.

import { useEffect, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { hostOf } from '../core/tile.js';
import { Actions, Button, DocsTip, ErrorText, Field, StatusText, SubmitButton, TextInput, clock, useAction } from '../ui/components.jsx';
import { openAddDen } from '../ui/dialogs.js';
import { StripLine } from '../ui/strip.jsx';
import { Dialog } from '../manage.jsx';
import { Proof } from './confirm.jsx';

// OFFER_WHY says why the approving device can't sign the new one in to a
// den, by the service's reason.
const OFFER_WHY = {
    offline: 'Offline',
    signed_out: 'Signed out on this device',
    no_key: 'No DM recovery key on this device',
    waiting: "Starting over isn't finished",
    old: 'Runs an older Dens',
};

// CARRIED_WHY says it on the new device, the reason being the other's, and
// what gets this one in.
const CARRIED_WHY = {
    offline: "Offline on your other device. Once it's back, use Add a device in its menu there.",
    signed_out: 'Signed out on your other device. Sign in there, then use Add a device in its menu.',
    no_key: 'Your other device needs your DM recovery key for it first.',
    waiting: 'Finish starting over on your other device first.',
    old: 'Needs an update. Sign in with your password there.',
    failed: "Couldn't sign in. Use Add a device in its menu on your other device.",
};

// STARTED says how a den the approving device brings stands once the
// carry started: waiting for the new device's key, its key let in, or
// refused.
const STARTED = { '': 'Waiting', vouched: 'Let in', left: "Couldn't let it in" };

/** brought says how a den stands on Add a device's last screen, and whyNot
    why one isn't brought. */
export const brought = (state) => STARTED[state] ?? STARTED[''];
export const whyNot = (why) => OFFER_WHY[why] || '';

// DenRow names a den over its address's host, each an element of its own,
// since a den chooses its name and can take another's, with a note under
// them, as why or how it stands; children stand at its end.
export function DenRow({ den, note = '', children, ...rest }) {
    return (
        <li class="flex items-center gap-3 py-1" {...rest}>
            <span class="flex min-w-0 flex-1 flex-col">
                <span class="break-words" data-den-name>{den.name}</span>
                <span class="break-all text-xs text-base-content/60" data-den-host>{hostOf(den.url)}</span>
                {note && <span class="text-xs text-base-content/70" data-den-note>{note}</span>}
            </span>
            {children}
        </li>
    );
}

// DenList is a labelled list of dens, or nothing without any.
export function DenList({ label, children }) {
    if (!children.length) return null;
    return (
        <div>
            <p class="text-sm font-medium">{label}</p>
            <ul class="flex flex-col">{children}</ul>
        </div>
    );
}

/** CarryDialog is the offer, on the device that approved a new one, to
    sign it in to the member's other dens too: the new device by its own
    label, the dens it signs in to and, apart, those it can't with why,
    then the local password, or the phone's screen lock. carry is its
    entry in the dens list's carries. Before it starts, closing hides it,
    onHide, and only Decline declines; once started it says so, and Done or
    closing stops listing it while the carry runs on. */
export function CarryDialog({ carry, onHide }) {
    const [password, setPassword] = useState('');
    const [startedHere, setStartedHere] = useState(false);
    const act = useAction();
    const base = `/api/carries/${carry.id}`;
    const started = startedHere || carry.state === 'started';
    const dens = carry.dens || [];
    const bring = dens.filter((d) => d.bring);
    const not = dens.filter((d) => !d.bring);
    const end = () => act.run(() => api.del(base));

    function start(e) {
        e.preventDefault();
        act.run(async () => {
            // The password is sent once and kept nowhere after, whatever
            // the answer.
            try {
                await api.post(base, { password });
                setStartedHere(true);
            } finally {
                setPassword('');
            }
        });
    }

    const row = (d) => {
        const note = !d.bring ? OFFER_WHY[d.why] : started ? STARTED[d.state || ''] : '';
        return (
            <DenRow key={d.den_id} den={d} note={note || ''} data-carry-den={d.den_id} data-carry-bring={d.bring ? 'true' : 'false'}
                data-carry-state={started ? d.state || '' : undefined} />
        );
    };
    return (
        <Dialog title="Sign in to your other dens" onClose={started ? end : onHide} data-carry-offer={carry.id}>
            <div class="flex flex-col gap-3">
                <p class="break-words">
                    Your new device can sign in to your other dens too: <span class="font-medium" data-carry-label>{carry.label}</span>.{' '}
                    <DocsTip id={`docs-carry-${carry.id}`} page="usage/#signing-in-from-another-computer">
                        How one of your devices signs a new one in to your other dens.</DocsTip>
                </p>
                <DenList label="Signs in to">{bring.map(row)}</DenList>
                <DenList label="Can't sign in to">{not.map(row)}</DenList>
                {started ? (
                    <div class="flex flex-col gap-3" data-carry-started>
                        <StatusText kind="success" role="status">Started: the new device is signing in by itself.</StatusText>
                        <ErrorText message={act.error} />
                        <Actions><Button kind="primary" busy={act.busy} onClick={end} data-carry-done>Done</Button></Actions>
                    </div>
                ) : (
                    <form class="flex flex-col gap-3" onSubmit={start}>
                        <p class="text-sm">Go on only once the new device shows it's signed in.</p>
                        <Proof>
                            <Field label="Local password" hint="Your Dens password on this device, not a den password.">
                                <TextInput type="password" value={password} onInput={setPassword} autocomplete="current-password" required
                                    data-carry-password />
                            </Field>
                        </Proof>
                        <ErrorText message={act.error} />
                        <Actions>
                            <SubmitButton busy={act.busy} data-carry-start>{bring.length ? 'Sign it in' : 'Continue'}</SubmitButton>
                            <Button kind="quiet" disabled={act.busy} onClick={end} data-carry-decline>Decline</Button>
                        </Actions>
                        <p class="text-xs text-base-content/60">It waits until {clock(carry.expires_at)}.</p>
                    </form>
                )}
            </div>
        </Dialog>
    );
}

/** CarryLine is the notices strip's line for an offer whose dialog the
    member closed, whose Show, onShow, opens it again. */
export function CarryLine({ carry, onShow }) {
    return (
        <StripLine data-strip-carry={carry.id} actions={<Button onClick={onShow}>Show</Button>}>
            {carry.state === 'started' ? 'Your new device is signing in to your other dens: ' : 'Your new device can sign in to your other dens too: '}
            <span class="font-medium">{carry.label}</span>.
        </StripLine>
    );
}

// The entry of what was carried whose dialog the member opened, by its
// ID, which Approvals shows over the page, so the strip holds its lines
// alone.
let shown = '';
const shownWatchers = new Set();

function showCarried(id) {
    shown = id;
    for (const f of shownWatchers) f(id);
}

// carriedLine is what the notices strip says of an entry of what was
// carried: the dens still being brought, else those left to sign in to.
function carriedLine(entry) {
    const dens = entry.dens || [];
    const bringing = dens.filter((d) => d.state === 'bringing');
    const left = dens.filter((d) => d.state === 'left');
    const named = (some) => (some.length === 1 ? some[0].name : `${some.length} dens`);
    if (bringing.length) return `Your other device is signing this one in to ${named(bringing)}.`;
    if (left.length) return `${named(left)} ${left.length === 1 ? 'waits' : 'wait'} for you to sign in.`;
    return "You're signed in to your other dens.";
}

/** CarriedLines are the notices strip's lines on the new device, one for
    each entry of the dens list's carried, each with Show, which opens its
    dialog. */
export function CarriedLines({ list }) {
    return (list || []).map((entry) => (
        <StripLine key={entry.id} data-strip-carried={entry.id} actions={<Button onClick={() => showCarried(entry.id)}>Show</Button>}>
            {carriedLine(entry)}
        </StripLine>
    ));
}

/** CarriedShown is the dialog a carried line's Show opens, for its entry
    in list, the dens list's carried, or null while that isn't in. It
    closes as its entry leaves the list. */
export function CarriedShown({ list }) {
    const [id, setID] = useState(shown);
    useEffect(() => {
        shownWatchers.add(setID);
        return () => shownWatchers.delete(setID);
    }, []);
    const entry = list?.find((k) => k.id === id);
    // An entry that left the list is forgotten, so a later one of the same
    // ID doesn't open unasked.
    useEffect(() => {
        if (id && list && !entry) showCarried('');
    }, [id, !!list, !!entry]);
    if (!entry) return null;
    return <CarriedDialog key={entry.id} entry={entry} onClose={() => showCarried('')} />;
}

// CarriedDialog lists what another device is signing this one in to, each
// den as it stands: being signed in, signed in, or left to sign in to here,
// with Sign in, which opens the sign-in with the den's address and
// username filled in, and its identity pinned. Dismiss stops listing it.
function CarriedDialog({ entry, onClose }) {
    const act = useAction();
    const signIn = (d) => {
        // Closed first: the app's dialogs lie under this one.
        onClose();
        openAddDen({ den: d.url, username: d.username, name: d.name, denID: d.den_id });
    };
    return (
        <Dialog title="Your other dens" onClose={onClose} data-carried={entry.id}>
            <ul class="flex flex-col">
                {(entry.dens || []).map((d) => (
                    <DenRow key={d.den_id} den={d} note={d.state === 'left' ? CARRIED_WHY[d.why] || '' : ''}
                        data-carried-den={d.den_id} data-carried-state={d.state}>
                        {d.state === 'bringing' && (
                            <span class="flex shrink-0 items-center gap-1 text-sm text-base-content/70">
                                <span class="loading loading-spinner loading-xs"></span>Signing in
                            </span>
                        )}
                        {d.state === 'done' && <StatusText kind="success" inline class="shrink-0">Signed in</StatusText>}
                        {d.state === 'left' && (
                            <Button class="shrink-0" onClick={() => signIn(d)} data-carried-signin={d.den_id}>Sign in</Button>
                        )}
                    </DenRow>
                ))}
            </ul>
            <ErrorText message={act.error} />
            <Actions>
                <Button kind="quiet" busy={act.busy} onClick={() => act.run(async () => {
                    await api.del(`/api/carried/${entry.id}`);
                    onClose();
                })} data-carried-dismiss>Dismiss</Button>
            </Actions>
        </Dialog>
    );
}
