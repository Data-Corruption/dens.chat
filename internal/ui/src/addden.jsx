// Adding a den to this device, and the screen with none yet: Add a den,
// by another device's code, by an invite, or by the den's address and the
// member's password there; setting up the den this install hosts, once
// hosting is on, while it has no owner; and with no den the mark and the
// ways in. The app holds them, and anything on the page opens the first
// (ui/dialogs.js).

import { useContext, useRef, useState } from 'preact/hooks';
import { api } from './core/api.js';
import {
    ADDRESS, Actions, Button, DocsTip, ErrorText, Field, Lead, PLAIN, PasswordFields, StatusText, SubmitButton, TextInput, buttonClass, checkPasswords,
    useAction,
} from './ui/components.jsx';
import { openSettings } from './ui/dialogs.js';
import { CogIcon } from './ui/icons.jsx';
import { readPasted } from './core/join.js';
import { Dialog } from './manage.jsx';
import { ScreenLock } from './private/confirm.jsx';
import { SignInSteps } from './private/private.jsx';
import { ReadCode } from './private/link.jsx';
import { coarse } from './core/touch.js';
import { steamCards, youTubePlayers } from './chat/links.js';

const PASSWORD_HINT = "You'll need it to sign in on a new device. The den never sees it, so reusing one across dens is safe.";

// SettingsCog opens the settings where no den's list holds their cog: a
// link to where they were a page of their own, which the page opens as a
// dialog. The browser checks and the Android walk take it, by its href and
// its label, for the page paired with no den joined.
function SettingsCog() {
    return (
        <a href="/settings" class={`${buttonClass('quiet')} btn-square`} aria-label="Settings" title="Settings"
            onClick={(e) => {
                e.preventDefault();
                openSettings();
            }}>
            <CogIcon />
        </a>
    );
}

// Ways are the ways in to a den, each a step of Add a den: another device's
// code, an invite, and, smaller, an address with a password. first says
// this device is in no den yet, as one new to Dens.
function Ways({ first, onPick }) {
    return (
        <div class="flex w-full flex-col gap-2">
            <Button kind="primary" size="md" onClick={() => onPick('code')} data-add="code">{first ? 'I already use Dens' : "It's on my other device"}</Button>
            <Button size="md" onClick={() => onPick('invite')} data-add="invite">I have an invite</Button>
            <button type="button" class="link link-primary min-h-6 self-center text-sm" onClick={() => onPick('address')} data-add="address">Sign in another way</button>
        </div>
    );
}

// NoDens is the page with no den joined: the mark and the ways in, with
// hosting one under them where this install can, and the settings' cog. A
// phone that was asked nothing says here that link previews are on.
export function NoDens({ offerHosting, onAdd }) {
    const unasked = useContext(ScreenLock).on && youTubePlayers() && steamCards();
    return (
        <Lead>
            <section class="card relative bg-base-200" data-no-dens>
                <div class="card-body items-center gap-4 text-center">
                    <div class="absolute right-3 top-3"><SettingsCog /></div>
                    <p class="text-lg">You're not in a den yet.</p>
                    <Ways first onPick={(way) => onAdd({ way })} />
                    {offerHosting && (
                        <button type="button" class="link link-primary min-h-6 text-sm" onClick={() => openSettings('system')}>Host one on this computer</button>
                    )}
                    {unasked && (
                        <p class="text-sm text-base-content/70" data-previews-on>
                            YouTube and Steam previews are on.{' '}
                            <button type="button" class="link link-primary min-h-6" onClick={() => openSettings('chat')}>Change</button>
                        </p>
                    )}
                </div>
            </section>
        </Lead>
    );
}

function useForm(initial) {
    const [form, setForm] = useState(initial);
    return [form, (key, value) => setForm((f) => ({ ...f, [key]: value })), setForm];
}

// AccountFields asks for the member's name on a den and their password there.
function AccountFields({ form, set }) {
    return (
        <>
            <Field label="Username" hint="2 to 32 letters, digits and _. It can't change later.">
                <TextInput value={form.username} onInput={(v) => set('username', v)} autocomplete="username" required {...PLAIN} />
            </Field>
            <Field label="Display name" hint="What others see. You can change it later.">
                <TextInput value={form.displayName} onInput={(v) => set('displayName', v)} required maxlength="32" />
            </Field>
            <PasswordFields password={form.password} setPassword={(v) => set('password', v)} confirm={form.confirm}
                setConfirm={(v) => set('confirm', v)} hint={PASSWORD_HINT} />
        </>
    );
}

// hostOf is an address's host, which stands for a den's name until the
// den says it.
function hostOf(url) {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

// Where is the den's address, small under a step's title, the den's name.
function Where({ url }) {
    return url ? <p class="-mt-2 truncate text-sm text-base-content/70" data-den-address>{url}</p> : null;
}

// AddDen adds a den, a screen at a time, from one of three ways in: the
// code another of the member's devices shows, which signs in to every den
// that one is in; an invite, which shows its den and then joins it as
// someone new or signs in to an account there; or the den's address, which
// signs in with the password there. A sign-in
// that waits for another device's approval goes on a step at a time, from
// the service's record of it. Each step past the first is titled with
// the den's name where it's known, from an invite or a den signed in to
// before, or else its address's host, the address small under it. Where
// this install could host a den and doesn't, offerHosting, it leads there
// too. start is where it opens: {} at its ways in, { way } at one of them,
// { den, username, name }
// to sign in to a den again, with recover by a recovery code, and denID
// for a den another device left to sign in to, whose identity the sign-in
// pins; or { pending } at a sign-in the service holds. onSignedIn takes
// the ID of a den the member signed in to, as they close its last step.
export function AddDen({ start, signIns, dens, offerHosting, onJoined, onSignedIn, onClose, onPending }) {
    const again = !!start.den;
    const [step, setStep] = useState(again ? 'signin' : start.way || 'ways');
    const [address, setAddress] = useState('');
    const [invite, setInvite] = useState('');
    // A sign-in opened at its waiting step goes on from its own den, as by
    // a recovery code.
    const [den, setDen] = useState(start.den || start.pending?.url || '');
    const [preview, setPreview] = useState(null);
    const [recovering, setRecovering] = useState(!!start.recover);
    const [form, set, setForm] = useForm({
        username: start.username || start.pending?.username || '', displayName: '', password: '', confirm: '', code: '',
    });
    const [done, setDone] = useState(null);
    // problem is what's wrong with the way in at, address or invite.
    const [problem, setProblem] = useState({ at: '', text: '' });
    const act = useAction();
    // The request's answer shows the sign-in until the service's list has
    // it, and its leaving the list then ends it.
    const listed = start.pending ? signIns.find((p) => p.id === start.pending.id) : null;
    const seen = useRef('');
    if (listed) seen.current = listed.id;
    const pending = listed || (start.pending && seen.current !== start.pending.id ? start.pending : null);

    // take reads what was typed or pasted in a way in, at, as an address or
    // an invite, whichever it is.
    function take(e, at, text) {
        e.preventDefault();
        act.setError('');
        const pasted = readPasted(text);
        if (!pasted.kind) {
            return setProblem({ at, text: at === 'invite' ? "That isn't an invite. Invites start with dens1:." : "That isn't a den's address. One looks like den.example.com." });
        }
        setProblem({ at: '', text: '' });
        setDen(pasted.value);
        if (pasted.kind === 'address') return setStep('signin');
        setProblem({ at, text: '' });
        act.run(async () => {
            const data = await api.post('/api/dens/preview', { invite: pasted.value });
            setPreview(data.den);
            setStep('choose');
        });
    }

    function join(e) {
        e.preventDefault();
        const problem = checkPasswords(form.password, form.confirm);
        if (problem) return act.setError(problem);
        act.run(async () => {
            onJoined(await api.post('/api/dens/join', { invite: den, username: form.username, display_name: form.displayName, password: form.password }));
        });
    }

    function signIn(e) {
        e.preventDefault();
        if (recovering) {
            const problem = checkPasswords(form.password, form.confirm);
            if (problem) return act.setError(problem);
        }
        // The den's ID goes only with the den it came with.
        const pinned = start.denID && den === start.den ? { den_id: start.denID } : {};
        act.run(async () => {
            const result = await api.post('/api/dens/signin', {
                den, username: form.username, password: form.password, recovery_code: recovering ? form.code : '', ...pinned,
            });
            setForm((f) => ({ ...f, password: '', confirm: '', code: '' }));
            if (result.pending) return onPending(result.pending);
            setDone({
                id: result.den.den_id, name: result.den.name, url: result.den.url, left: result.recovery_codes_left, signedOut: result.signed_out,
                key: result.den.seal,
            });
            setStep('done');
        });
    }

    function back(to) {
        act.setError('');
        setProblem({ at: '', text: '' });
        setStep(to);
    }

    // The den's address, and its name where it's known.
    const url = preview?.url || (den.startsWith('dens1:') ? '' : den);
    const name = preview?.name || start.name || hostOf(url);
    // A way in: its field, with its Continue to its right, and what's wrong
    // with what was put in it under them.
    const way = (at, label, value, onInput, placeholder, props) => (
        <form class="flex flex-col gap-1" onSubmit={(e) => take(e, at, value)} data-way={at}>
            <Field label={label}>
                <div class="flex gap-2">
                    <TextInput value={value} onInput={onInput} placeholder={placeholder} autocomplete="off" required {...props} />
                    <SubmitButton kind="secondary" size="md" busy={act.busy && problem.at === at}>Continue</SubmitButton>
                </div>
            </Field>
            {problem.at === at && <ErrorText message={problem.text || act.error} />}
            <Actions><Button kind="quiet" onClick={() => back('ways')}>Back</Button></Actions>
        </form>
    );

    let title = 'Add a den';
    let body;
    if (start.pending) {
        const p = pending || start.pending;
        title = dens.find((d) => d.den_id === p.den_id)?.name || p.den_name || start.name || hostOf(p.url);
        body = pending ? (
            <>
                {!p.linked && <Where url={p.url} />}
                <SignInSteps p={pending} onDone={() => (pending.stage === 'done' ? onSignedIn(pending.den_id) : onClose())} onRecover={() => {
                    onPending(null);
                    setRecovering(true);
                    setStep('signin');
                }} onAgain={() => {
                    onPending(null);
                    setStep('code');
                }} />
            </>
        ) : (
            <div class="flex flex-col gap-2">
                <span class="loading loading-dots loading-sm"></span>
                <Actions><Button kind="quiet" onClick={onClose}>Close</Button></Actions>
            </div>
        );
    } else if (step === 'ways') {
        body = (
            <div class="flex flex-col gap-3">
                <Ways first={!dens.length} onPick={back} />
                <Actions><Button kind="quiet" onClick={onClose}>Cancel</Button></Actions>
                {offerHosting && (
                    <p class="text-sm text-base-content/70">
                        Want a den of your own?{' '}
                        <button type="button" class="link link-primary" onClick={() => {
                            onClose();
                            openSettings('system');
                        }}>
                            Host one on this computer
                        </button>
                    </p>
                )}
            </div>
        );
    } else if (step === 'code') {
        body = (
            <ReadCode onPending={onPending} onBack={() => back('ways')} onDevice={(code) => {
                setDen(code.url);
                set('username', code.username);
                setStep('signin');
            }} />
        );
    } else if (step === 'invite') {
        body = way('invite', 'Invite', invite, setInvite, 'dens1:…', { ...PLAIN, autofocus: !coarse() });
    } else if (step === 'address') {
        body = way('address', 'Den address', address, setAddress, 'den.example.com', { ...ADDRESS, autofocus: !coarse() });
    } else if (step === 'choose') {
        title = name;
        body = (
            <div class="flex flex-col gap-3">
                <Where url={url} />
                <Actions>
                    <Button kind="primary" onClick={() => back('join')}>Join as someone new</Button>
                    <Button onClick={() => back('signin')}>Sign in to my account there</Button>
                    <Button kind="quiet" onClick={() => back('invite')}>Back</Button>
                </Actions>
            </div>
        );
    } else if (step === 'join') {
        title = name;
        body = (
            <form class="flex flex-col gap-2" onSubmit={join}>
                <Where url={url} />
                <AccountFields form={form} set={set} />
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy}>Join</SubmitButton>
                    <Button kind="quiet" disabled={act.busy} onClick={() => back('choose')}>Back</Button>
                </Actions>
            </form>
        );
    } else if (step === 'signin') {
        title = name;
        body = (
            <form class="flex flex-col gap-2" onSubmit={signIn}>
                <Where url={url} />
                <Field label="Username">
                    <TextInput value={form.username} onInput={(v) => set('username', v)} autocomplete="username" required {...PLAIN} />
                </Field>
                {recovering ? (
                    <>
                        <Field label="Recovery code" hint="One of the codes you saved when you joined. It works once.">
                            <TextInput value={form.code} onInput={(v) => set('code', v)} autocomplete="off" required class="input w-full font-mono" {...PLAIN} />
                        </Field>
                        <PasswordFields password={form.password} setPassword={(v) => set('password', v)} confirm={form.confirm}
                            setConfirm={(v) => set('confirm', v)} hint="Your new password for this den." />
                    </>
                ) : (
                    <Field label="Den password">
                        <TextInput type="password" value={form.password} onInput={(v) => set('password', v)} autocomplete="current-password" required
                            autofocus={!!form.username} />
                    </Field>
                )}
                <div>
                    <button type="button" class="link link-primary text-sm" onClick={() => {
                        setRecovering(!recovering);
                        act.setError('');
                    }}>
                        {recovering ? 'I know my password' : 'Forgot your password? Use a recovery code'}
                    </button>
                </div>
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy}>Sign in</SubmitButton>
                    {!again && <Button kind="quiet" disabled={act.busy} onClick={() => back(preview ? 'choose' : 'address')}>Back</Button>}
                </Actions>
            </form>
        );
    } else if (step === 'done') {
        title = done.name;
        const left = done.left === 1 ? '1 recovery code left' : `${done.left} recovery codes left`;
        const others = !done.signedOut ? '' : done.signedOut === 1 ? ' 1 other device was signed out.' : ` ${done.signedOut} other devices were signed out.`;
        body = (
            <div class="flex flex-col gap-3">
                <Where url={done.url} />
                <StatusText kind="success">Signed in, with {left}.{others}</StatusText>
                {!done.key && <p class="text-sm text-base-content/70">To read your direct messages here, this device needs your DM recovery key.</p>}
                <Actions>
                    <Button kind="primary" onClick={() => onSignedIn(done.id)}>Done</Button>
                    {!done.key && (
                        <Button onClick={() => {
                            onSignedIn(done.id);
                            openSettings('password', done.id);
                        }}>Enter my key</Button>
                    )}
                </Actions>
            </div>
        );
    }
    return <Dialog title={title} onClose={onClose}>{body}</Dialog>;
}

// HostDen sets up the den this install hosts, once hosting is on: it
// names the den and gives its address, unless the den exists already, and
// makes its owner's account. With onClose it's a dialog over the page, and
// without, a card on the page with no den.
export function HostDen({ hosting, onJoined, onClose }) {
    const [form, set] = useForm({ username: '', displayName: '', password: '', confirm: '', name: '', url: 'https://' });
    const { busy, error, setError, run } = useAction();

    function submit(e) {
        e.preventDefault();
        const problem = checkPasswords(form.password, form.confirm);
        if (problem) return setError(problem);
        run(async () => {
            const result = await api.post('/api/den', {
                name: form.name, url: form.url, username: form.username, display_name: form.displayName, password: form.password,
            });
            onJoined(result);
        });
    }

    const title = hosting.created ? `Finish setting up ${hosting.name}` : 'Create your den';
    const docs = <DocsTip id="docs-host" page="hosting/">The whole setup, step by step: a domain, Caddy and your router.</DocsTip>;
    const body = (
        <>
            <p class="text-sm text-base-content/70">
                {hosting.created
                    ? "Your den exists, but its owner account doesn't yet. Create it to manage the den."
                    : 'Hosting is on. Name your den, give the address Caddy serves it at, and create your owner account.'}
                {onClose && <> {docs}</>}
            </p>
            {!hosting.serving && hosting.problem && <StatusText kind="warning" role="status">{hosting.problem}</StatusText>}
            <form class="flex flex-col gap-2" onSubmit={submit} data-host-den>
                {!hosting.created && (
                    <>
                        <Field label="Den name">
                            <TextInput value={form.name} onInput={(v) => set('name', v)} required maxlength="32" />
                        </Field>
                        <Field label="Public address" hint="The address members use to connect, such as https://den.example.com.">
                            <TextInput type="url" value={form.url} onInput={(v) => set('url', v)} required {...PLAIN} />
                        </Field>
                    </>
                )}
                <AccountFields form={form} set={set} />
                <ErrorText message={error} />
                <Actions>
                    <SubmitButton busy={busy} size={onClose ? 'sm' : 'md'}>{hosting.created ? 'Create owner account' : 'Create den'}</SubmitButton>
                    {onClose && <Button kind="quiet" disabled={busy} onClick={onClose}>Cancel</Button>}
                </Actions>
            </form>
        </>
    );
    if (onClose) return <Dialog title={title} onClose={onClose}>{body}</Dialog>;
    return (
        <section class="card bg-base-200">
            <div class="card-body gap-3">
                <h2 class="card-title">{title}{docs}</h2>
                {body}
            </div>
        </section>
    );
}
