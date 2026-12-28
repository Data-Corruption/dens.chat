// Adding a device by one code. On the device that's in: the local
// password or the phone's screen lock, the code to scan or type, then who
// read it, with Allow, and the dens it signs in to. On the new device: the
// camera or the code typed, then the wait for Allow. The service holds the
// link and the sign-in, in the dens list; the code itself is this dialog's
// alone, and goes with it.

import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { readSignInCode } from '../core/signincode.js';
import { hostOf } from '../core/tile.js';
import {
    ADDRESS, Actions, Button, DocsLink, ErrorText, Field, PLAIN, StatusText, SubmitButton, TextInput, clock, useAction,
} from '../ui/components.jsx';
import { QRCode, Scanner, useCamera } from '../ui/scan.jsx';
import { Dialog } from '../manage.jsx';
import { DenList, DenRow, brought, whyNot } from './carry.jsx';
import { Proof } from './confirm.jsx';

const ENDED = 'That code ran out or was used. Show a new one.';

/** linkDen is the den a new device signs in to first: the one asked for,
    or the first of the list that can take a code from this device. */
export function linkDen(dens, denID) {
    return denID ? dens.find((d) => d.den_id === denID) : dens.find((d) => d.links);
}

/** linkBlocked says why this device can't show a code for a den, or ''
    where only the den's age is in the way, or nothing is. */
export function linkBlocked(den) {
    if (den.links) return '';
    if (den.state !== 'connected') return `${den.name} is offline. Try again once it's back.`;
    if (!den.seal) return `This device needs your DM recovery key for ${den.name} first.`;
    if (den.start_over) return `Finish starting over in ${den.name} first.`;
    return '';
}

// noneCan says why no den can: those that need an update, by name, or
// what stands in the way of the first.
function noneCan(dens) {
    const old = dens.filter((d) => !d.links && !linkBlocked(d)).map((d) => d.name);
    if (old.length) return `${old.join(', ')} ${old.length > 1 ? 'need' : 'needs'} an update for this.`;
    return dens.length ? linkBlocked(dens[0]) : '';
}

/** AddDevice signs a new device in to every den this one is in. dens, link
    and carries are the dens list's; denID is the den whose menu opened it,
    or '' from the settings. link alone, asking or ready, opens it too, as
    after the page loaded again. */
export function AddDevice({ dens, denID = '', link, carries, onClose }) {
    const [chosen, setChosen] = useState(denID);
    const [picking, setPicking] = useState(false);
    const [password, setPassword] = useState('');
    const [code, setCode] = useState(null);
    const [old, setOld] = useState(false);
    const act = useAction();
    const mine = link && (!code || link.id === code.id) ? link : null;
    // The code's answer may come before the list that holds its link.
    const seen = useRef('');
    if (code && mine) seen.current = code.id;
    const stage = mine && (code || mine.stage === 'asking' || mine.stage === 'ready') ? mine.stage
        : code ? (seen.current === code.id ? 'ended' : 'open') : '';
    const id = code?.id || (stage ? mine.id : '');
    const den = linkDen(dens, chosen);
    const able = dens.filter((d) => d.links);

    // drop ends the link, and stops listing what it brought. Only Not me
    // undoes an Allow, pressed here or on another page.
    const drop = async (refuse = false) => {
        if (mine?.carry) await api.del(`/api/carries/${mine.carry}`);
        if (id) await api.del(`/api/links/${id}${refuse ? '?refuse=1' : ''}`);
        setCode(null);
    };
    const leave = (refuse) => {
        if (act.busy) return false;
        drop(refuse).catch(() => {});
        return onClose();
    };
    const close = () => leave(false);
    const again = () => act.run(() => drop());
    const open = (e) => {
        e.preventDefault();
        act.run(async () => {
            try {
                setCode(await api.post(`/api/dens/${den.den_id}/link`, { password }));
                setPicking(false);
            } finally {
                setPassword('');
            }
        });
    };

    let body;
    if (stage === 'asking') {
        body = (
            <div class="flex flex-col gap-3" data-link-asking>
                <p class="break-words text-lg"><span class="font-semibold" data-link-label>{mine.label}</span> wants to sign in as you.</p>
                <ErrorText message={act.error} />
                <Actions>
                    <Button kind="primary" size="md" busy={act.busy} onClick={() => act.run(() => api.post(`/api/links/${id}/allow`))}>Allow</Button>
                    <Button size="md" disabled={act.busy} onClick={() => leave(true)}>Not me</Button>
                </Actions>
            </div>
        );
    } else if (stage === 'ready') {
        const carry = (carries || []).find((c) => c.id === mine.carry);
        const first = dens.find((d) => d.den_id === mine.den_id);
        body = (
            <div class="flex flex-col gap-3" data-link-ready>
                <StatusText kind="success" role="status"><span class="font-semibold">{mine.label}</span> is ready.</StatusText>
                <DenList label="Your dens">
                    {[
                        ...(first ? [<DenRow key={first.den_id} den={first} note={brought('vouched')} />] : []),
                        ...(carry?.dens || []).map((d) => (
                            <DenRow key={d.den_id} den={d} note={d.bring ? brought(d.state) : whyNot(d.why)} data-carry-den={d.den_id} />
                        )),
                    ]}
                </DenList>
                <Actions><Button kind="primary" onClick={close}>Done</Button></Actions>
            </div>
        );
    } else if (stage === 'open' || stage === 'checking') {
        body = (
            <div class="flex flex-col gap-3" data-link-code>
                <p>On the new device, choose <b>I already use Dens</b> and scan this.</p>
                {code.code && <QRCode code={code.code} label="Code for the new device to scan" />}
                <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                    <dt class="text-base-content/70">Address</dt>
                    <dd class="select-all break-all font-mono" data-code-url>{code.url}</dd>
                    <dt class="text-base-content/70">Code</dt>
                    <dd class="select-all font-mono" data-code-secret>{code.secret}</dd>
                </dl>
                <p class="text-xs text-base-content/60" role="status">
                    {stage === 'checking' ? 'Checking the new device…' : `Works once, until ${clock(mine?.expires_at || Date.now() + 180000)}. Don't share it.`}
                </p>
                <ErrorText message={act.error} />
                <Actions>
                    <Button disabled={act.busy} onClick={close}>Cancel</Button>
                    {able.length > 1 && stage === 'open' && (
                        <Button kind="quiet" busy={act.busy} onClick={() => act.run(async () => {
                            await drop();
                            setPicking(true);
                        })}>Use another den</Button>
                    )}
                </Actions>
            </div>
        );
    } else if (stage) {
        body = (
            <div class="flex flex-col gap-3" data-link-ended>
                <p>{stage === 'failed' ? "That sign-in couldn't be checked. Show a new code." : ENDED}</p>
                <ErrorText message={act.error} />
                <Actions>
                    <Button kind="primary" busy={act.busy} onClick={again}>Show a new code</Button>
                    <Button kind="quiet" disabled={act.busy} onClick={close}>Close</Button>
                </Actions>
            </div>
        );
    } else if (old || (den && !den.links && !linkBlocked(den))) {
        return <OldWay den={den || dens[0]} onClose={onClose} />;
    } else if (!den?.links) {
        body = (
            <div class="flex flex-col gap-3" data-link-blocked>
                <p>{den ? linkBlocked(den) : noneCan(dens)}</p>
                <Actions><Button kind="primary" onClick={onClose}>Close</Button></Actions>
                {dens.length > 0 && <Another onClick={() => setOld(true)} />}
            </div>
        );
    } else {
        body = (
            <form class="flex flex-col gap-3" onSubmit={open} data-link-start>
                <p>Open Dens on the new device first. <DocsLink page="install/" label="Need the app?" /></p>
                {picking && (
                    <Field label="Den">
                        <select class="select w-full" value={den.den_id} onChange={(e) => setChosen(e.currentTarget.value)}>
                            {able.map((d) => <option key={d.den_id} value={d.den_id}>{d.name}</option>)}
                        </select>
                    </Field>
                )}
                <Proof>
                    <Field label="Dens password" hint="The one that opens Dens on this device.">
                        <TextInput type="password" value={password} onInput={setPassword} autocomplete="current-password" required autofocus />
                    </Field>
                </Proof>
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy}>Show code</SubmitButton>
                    <Button kind="quiet" disabled={act.busy} onClick={close}>Cancel</Button>
                </Actions>
                <Another onClick={() => setOld(true)} />
            </form>
        );
    }
    return <Dialog title="Add a device" onClose={close} data-add-device>{body}</Dialog>;
}

function Another({ onClick }) {
    return <div><button type="button" class="link link-primary min-h-6 text-sm" onClick={onClick}>Sign in another way</button></div>;
}

// OldWay is the way a den that takes no code still needs: the den's address
// and the member's username, for the new device to sign in with their den
// password, which a device of theirs then approves. A request that comes
// closes it, its dialog taking its place.
function OldWay({ den, onClose }) {
    const [view, setView] = useState(null);
    const [error, setError] = useState('');
    useEffect(() => {
        api.get(`/api/dens/${den.den_id}/device-code`).then(setView, (e) => setError(e.message));
    }, [den.den_id]);
    const [before] = useState(() => new Set((den.requests || []).map((r) => r.id)));
    useEffect(() => {
        if ((den.requests || []).some((r) => !before.has(r.id))) onClose();
    }, [den.requests]);
    return (
        <Dialog title="Sign in another way" onClose={onClose}>
            {error ? <ErrorText message={error} /> : !view ? <span class="loading loading-dots loading-sm"></span> : (
                <div class="flex flex-col gap-3" data-old-way>
                    <p>
                        On the new device, choose <b>I already use Dens</b> and scan this. You'll need your password for{' '}
                        <span class="font-medium">{den.name}</span>.
                    </p>
                    <QRCode code={view.code} label="Code for the new device to scan" />
                    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                        <dt class="text-base-content/70">Address</dt>
                        <dd class="select-all break-all font-mono" data-code-url>{view.url}</dd>
                        <dt class="text-base-content/70">Username</dt>
                        <dd class="select-all font-mono" data-code-username>{view.username}</dd>
                    </dl>
                </div>
            )}
            <Actions><Button kind="primary" onClick={onClose}>Done</Button></Actions>
        </Dialog>
    );
}

/** ReadCode signs this device in by the code another of the member's shows,
    scanned, or typed where there's no camera or the member would rather.
    onPending takes the sign-in it starts; onDevice an older way's code,
    which holds an address and a username. */
export function ReadCode({ onPending, onDevice, onBack }) {
    const camera = useCamera();
    const [typing, setTyping] = useState(false);
    const [form, setForm] = useState({ den: '', secret: '' });
    const [note, setNote] = useState('');
    const act = useAction();
    const send = (body) => act.run(async () => onPending(await api.post('/api/dens/link', body)));

    function scanned(text) {
        const code = readSignInCode(text);
        if (code.kind === 'link') {
            setNote('');
            send({ den: code.url, den_id: code.den_id, secret: code.secret });
            return true;
        }
        if (code.kind === 'device') {
            onDevice(code);
            return true;
        }
        setNote(code.kind === 'digits' ? 'Those are digits. Scan the code from Add a device.' : "That code isn't one from Dens.");
        return false;
    }

    const where = (
        <div>
            <p>On your other device, open <b>Settings</b> and choose <b>Add a device</b>.</p>
            <p class="text-xs text-base-content/60">Not there? Choose <b>Add device</b> in a den's menu.</p>
        </div>
    );
    if (camera === null) return <span class="loading loading-dots loading-sm"></span>;
    if (camera && !typing) {
        return (
            <div class="flex flex-col gap-3" data-read-code>
                {where}
                {act.busy ? <span class="loading loading-spinner mx-auto" role="status" aria-label="Signing in"></span>
                    : act.error ? <ErrorText message={act.error} /> : <Scanner onCode={scanned} />}
                {note && <StatusText kind="warning" role="status">{note}</StatusText>}
                <Actions>
                    {act.error && <Button kind="primary" onClick={() => act.setError('')}>Scan again</Button>}
                    <Button disabled={act.busy} onClick={() => {
                        act.setError('');
                        setTyping(true);
                    }}>Type a code instead</Button>
                    <Button kind="quiet" disabled={act.busy} onClick={onBack}>Back</Button>
                </Actions>
            </div>
        );
    }
    return (
        <form class="flex flex-col gap-3" data-read-code onSubmit={(e) => {
            e.preventDefault();
            send(form);
        }}>
            {where}
            <Field label="Address">
                <TextInput value={form.den} onInput={(den) => setForm((f) => ({ ...f, den }))} placeholder="den.example.com" autocomplete="off"
                    required data-type-url {...ADDRESS} />
            </Field>
            <Field label="Code">
                <TextInput value={form.secret} onInput={(secret) => setForm((f) => ({ ...f, secret }))} placeholder="ABCD-EFGH-IJKL-MNOP"
                    autocomplete="off" required class="input w-full font-mono" data-type-secret {...PLAIN} />
            </Field>
            <ErrorText message={act.error} />
            <Actions>
                <SubmitButton busy={act.busy}>Continue</SubmitButton>
                <Button kind="quiet" disabled={act.busy} onClick={() => (camera ? setTyping(false) : onBack())}>Back</Button>
            </Actions>
        </form>
    );
}

// OVER says how a sign-in by a code ended without signing in.
const OVER = { refused: 'Your other device turned this one away.', cancelled: ENDED, expired: ENDED };

/** LinkSteps is a sign-in on this device by another's code, p: the wait for
    Allow, or how it ended. Done, it goes by itself, onDone; onAgain goes
    back to reading a code. */
export function LinkSteps({ p, onDone, onAgain }) {
    const act = useAction();
    const dismiss = (then) => act.run(async () => {
        await api.del(`/api/dens/signin/${p.id}`);
        then?.();
    });
    const done = p.stage === 'done';
    useEffect(() => {
        if (done) dismiss(onDone);
    }, [done]);
    const over = OVER[p.stage] || (p.stage === 'failed' && (p.error || "That sign-in couldn't be checked. Show a new code."));
    return (
        <div class="flex flex-col gap-3" data-signin-steps data-link-steps={p.stage}>
            {over ? <p>{over}</p> : (
                <p role="status" class="break-words">
                    <span class="loading loading-spinner loading-sm mr-2 align-middle"></span>
                    Signing in to <b>{p.den_name || hostOf(p.url)}</b> as <b>@{p.username}</b>.{!done && ' Press Allow on your other device.'}
                </p>
            )}
            <ErrorText message={act.error} />
            {!done && (
                <Actions>
                    {over && onAgain && <Button kind="primary" busy={act.busy} onClick={() => dismiss(onAgain)}>Use a new code</Button>}
                    <Button kind="quiet" disabled={act.busy} onClick={() => dismiss(onDone)}>{over ? 'Close' : 'Cancel'}</Button>
                </Actions>
            )}
        </div>
    );
}
