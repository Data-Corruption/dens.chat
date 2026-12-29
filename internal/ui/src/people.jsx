// Members: the member list, profile cards, with the other dens where the
// member put someone's accounts together and Link and Separate, editing your
// own profile and status, and staff removing someone.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from './core/api.js';
import { HoverRow, Picture, Shown, usePicture } from './appearance/animations.js';
import { Avatar } from './ui/avatar.jsx';
import { openLinkPicker } from './ui/dialogs.js';
import { linksAccounts } from './core/linkpicker.js';
import { hostOf, isGone } from './core/tile.js';
import {
    Actions, Button, Choices, ColorField, ErrorText, Field, HoverTip, LongName, PreviewFrame, StatusText, SubmitButton, TextInput, Tip, buttonClass, clock, day, dayTime,
    useAction, useLater,
} from './ui/components.jsx';
import { CropDialog } from './ui/crop.jsx';
import { fileURL, formatSize, thumbURL, upload, uploadAnimated } from './chat/files.jsx';
import { CalendarIcon, CrownIcon, EyeIcon, ShieldIcon } from './ui/icons.jsx';
import { Dialog } from './manage.jsx';
import { Markdown } from './chat/markdown.jsx';
import { MenuButton, PointerMenu, SheetItems, ownsMenu, rightClick } from './ui/menus.jsx';
import { FONTS, cleanStyle, fontFamily } from './appearance/names.js';
import { Name } from './appearance/names.jsx';
import { useLayer, useNarrow } from './core/nav.js';
import { VerifiedMark } from './private/private.jsx';
import { ExpirySetting } from './chat/disappearing.jsx';
import { badgeTip, zone } from './chat/denevents.js';
import { Sheet } from './ui/sheet.jsx';
import { useCoarse } from './core/touch.js';
import { roleNames } from './core/roles.js';

const MAX_BIO = 300;
const MAX_STATUS = 80;

/** statusShown is a member's status as it shows at now: none once its
    end has passed, which the den sends nothing to say */
export function statusShown(member, now = Date.now()) {
    if (!member?.status) return '';
    return member.status_until && member.status_until <= now ? '' : member.status;
}

/** STATUS_ENDS are a status's ends, as the profile's Clear after lists
    them */
export const STATUS_ENDS = [['30m', '30 minutes'], ['1h', '1 hour'], ['4h', '4 hours'], ['today', 'Today'], ['never', 'Never']];

/** statusEnd is when an end of STATUS_ENDS falls from now, in Unix
    milliseconds: minutes on, the next midnight by this device's clock,
    or 0 for none */
export function statusEnd(key, now = new Date()) {
    const minutes = { '30m': 30, '1h': 60, '4h': 240 }[key];
    if (minutes) return now.getTime() + minutes * 60000;
    if (key !== 'today') return 0;
    const at = new Date(now);
    at.setHours(24, 0, 0, 0);
    return at.getTime();
}

/** statusEndText is an end a status already has, as Clear after lists
    it: the time of day, with its date where that isn't today's */
export function statusEndText(until, now = Date.now(), locale = undefined) {
    return new Date(until).toDateString() === new Date(now).toDateString() ? clock(until, locale) : dayTime(until, locale);
}

// The longest a timer waits in a browser, about 24 days; a status that
// ends later is looked at again then.
const LONGEST_WAIT = 2 ** 31 - 1;

/** useStatusClock renders again as the soonest of members' statuses
    ends, so each goes at its time */
function useStatusClock(members) {
    const [ticks, tick] = useState(0);
    const now = Date.now();
    let next = Infinity;
    for (const m of members) if (m?.status && m.status_until > now) next = Math.min(next, m.status_until);
    useEffect(() => {
        if (next === Infinity) return undefined;
        const t = setTimeout(() => tick((n) => n + 1), Math.min(next - Date.now() + 20, LONGEST_WAIT));
        return () => clearTimeout(t);
    }, [next, ticks]);
    return now;
}

// rank orders roles as the den does: staff act only on those below them.
export function rank(role) {
    return role === 'owner' ? 2 : role === 'moderator' ? 1 : 0;
}

export function isStaff(role) {
    return rank(role) > 0;
}

/** roleMark names the mark beside a staff member's name: Owner, a
    crown, or Moderator, a shield; a member has none */
export function roleMark(role) {
    return role === 'owner' ? 'Owner' : role === 'moderator' ? 'Moderator' : '';
}

// MARK is a role mark's color: darker than the icons' 60% of the text's,
// which falls under a graphic's 3:1 against the member list in some
// themes, Retro's among them.
export const MARK = 'text-base-content/80';

/** RoleMark is a staff member's mark beside their name, in place of a
    role's pill. Its boxes are flex boxes down to the icon, so no
    line of text sets its height, and each row centers it on the name.
    With id, its tip opens on a tap too, as on the card; without, the tip
    is hover's alone and its words are read with the row's, where the row
    or the name is a button. */
export function RoleMark({ role, id }) {
    const label = roleMark(role);
    if (!label) return null;
    const icon = <span class={`inline-flex ${MARK}`}>{role === 'owner' ? <CrownIcon size="h-4 w-4" /> : <ShieldIcon size="h-4 w-4" />}</span>;
    return (
        <span class="inline-flex shrink-0" data-role-mark={role}>
            {id ? <Tip id={id} label={label} trigger={icon} wrap="inline-flex">{label}</Tip> : <HoverTip label={label} tip={label}>{icon}</HoverTip>}
        </span>
    );
}

/** shownBadges are the badges a profile card shows: all but those its
    member hid, which their own copy of it alone carries */
export function shownBadges(badges) {
    return badges.filter((b) => !b.hidden);
}

/** alsoIn is the other dens, as { den_id, name, url, member_id, left },
    where the dens list's people put a member of denID as the same person,
    with their account there, in their group's order: none where no group
    holds them. left says the account's member is no longer in that den, by
    states, every den's state by its ID, where that den's is in: the card
    still lists it, since its Separate is the one way to take it out */
export function alsoIn(list, denID, memberID, states = null) {
    const group = (list?.people || []).find((g) => Array.isArray(g) && g.some((a) => a?.den_id === denID && a.member_id === memberID));
    const out = [];
    for (const a of group || []) {
        if (!a || a.den_id === denID || out.some((d) => d.den_id === a.den_id)) continue;
        const den = list.dens?.find((d) => d.den_id === a.den_id);
        const view = states?.get(a.den_id)?.view;
        const left = !!view && !view.members?.some((m) => m.id === a.member_id && !m.left_at);
        if (den) out.push({ den_id: den.den_id, name: den.name, url: den.url, member_id: a.member_id, left });
    }
    return out;
}

/** cardMenu lists what a profile card's ⋯ offers, each by key,
    label and whether it's a danger: comparing codes with a member whose
    Dens publishes an identity, where this member's keeps them; the
    owner's promoting a member or demoting a moderator; and removing
    someone of a lower rank, or banning one who left; and blocking them for
    oneself, unless they're blocked, whose card has Unblock standing out.
    One's own card offers none of them */
export function cardMenu({ self, role, member, kept, roles = false, blocked = false }) {
    if (self) return [];
    const left = !!member.left_at;
    const out = [];
    if (kept && member.identity && !left) out.push({ key: 'compare', label: kept.verified ? 'Compare codes again' : 'Compare codes', icon: 'compare' });
    if (roles && !left && isStaff(role)) out.push({ key: 'roles', label: 'Roles…', icon: 'roles' });
    if (role === 'owner' && !left && member.role === 'member') out.push({ key: 'promote', label: 'Promote to moderator', icon: 'up' });
    if (role === 'owner' && !left && member.role === 'moderator') out.push({ key: 'demote', label: 'Demote to member', icon: 'down' });
    if (!blocked) out.push({ key: 'block', label: 'Block…', icon: 'block' });
    if (rank(role) > rank(member.role)) out.push({ key: 'remove', label: left ? 'Ban…' : 'Remove from den…', icon: 'ban', danger: true });
    return out;
}

/** memberMenu lists what a right click on a member's row in the list
    offers: their profile, then what their card does, Message, or
    on one's own Edit profile and Notes, and what its ⋯ holds */
export function memberMenu({ self, role, member, kept, notes, roles = false }) {
    const left = !!member.left_at;
    return [
        { key: 'profile', label: 'Profile', icon: 'profile' },
        self && { key: 'edit', label: 'Edit profile', icon: 'edit' },
        self && notes && { key: 'notes', label: 'Notes', icon: 'notes' },
        !self && !left && { key: 'message', label: 'Message', icon: 'message' },
        ...cardMenu({ self, role, member, kept, roles }),
    ].filter(Boolean);
}

const byName = (a, b) => a.display_name.localeCompare(b.display_name);

// MemberList shows who's in the den, online first. With a mouse, a right
// click on a row opens what the member's card does, at the pointer, or as
// a sheet on the phone layout: card holds the viewer, their role, the
// identities their Dens keeps, and what the card's buttons do.
export function MemberList({ denID, members, online, card, onProfile }) {
    const narrow = useNarrow();
    const touch = useCoarse();
    const act = useAction();
    const [menu, setMenu] = useState(null);
    const here = members.filter((m) => !m.left_at);
    const now = useStatusClock(here);
    const on = here.filter((m) => online.has(m.id)).sort(byName);
    const off = here.filter((m) => !online.has(m.id)).sort(byName);
    function items(m) {
        const setRole = (next) => act.run(() => api.put(`/api/dens/${denID}/members/${m.id}/role`, { role: next }));
        const run = {
            profile: () => onProfile(m, menu?.row),
            edit: card.onEdit,
            notes: () => act.run(card.onNotes),
            message: () => act.run(() => card.onMessage(m)),
            compare: () => card.onCompare(m),
            roles: () => card.onRoles?.(m),
            promote: () => setRole('moderator'),
            demote: () => setRole('member'),
            block: () => card.onBlock(m),
            remove: () => card.onRemove(m),
        };
        const self = m.id === card.me.id;
        const kept = card.identities ? card.identities[m.id] || {} : null;
        return memberMenu({ self, role: card.role, member: m, kept, notes: !!card.onNotes, roles: !!card.hasRoles })
            .map((item) => ({ ...item, disabled: act.busy && ['message', 'notes', 'promote', 'demote'].includes(item.key), run: run[item.key] }));
    }
    const rightClicks = (m) => (card && !touch ? {
        onContextMenu: (e) => {
            const row = e.currentTarget;
            if (!ownsMenu(e.target, getSelection(), row)) return;
            e.preventDefault();
            const r = row.getBoundingClientRect();
            setMenu({ id: m.id, at: rightClick(e, row) || { x: r.left + 8, y: r.bottom }, row });
        },
    } : {});
    const opened = menu && here.find((m) => m.id === menu.id);
    const section = (title, list, dim) =>
        list.length > 0 && (
            <div>
                <h3 class="cursor-default select-none px-2 pt-2 text-xs font-semibold uppercase text-base-content/60">
                    {title} — {list.length}
                </h3>
                <ul>
                    {list.map((m) => (
                        <li key={m.id} class="relative">
                            <HoverRow
                                as="button"
                                type="button"
                                class={`flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-base-300/60 pointer-coarse:min-h-11 ${dim ? 'opacity-60' : ''} ${menu?.id === m.id ? 'bg-base-300/60' : ''}`}
                                onClick={(e) => onProfile(m, e.currentTarget)}
                                {...rightClicks(m)}
                            >
                                <Avatar member={m} size="sm" online={online.has(m.id)} />
                                <span class="flex min-w-0 flex-1 flex-col">
                                    <span class="flex min-w-0 items-center gap-1">
                                        <LongName name={m.display_name} member={m} />
                                        <RoleMark role={m.role} />
                                    </span>
                                    {statusShown(m, now) && <span class="truncate text-xs text-base-content/70" data-status>{statusShown(m, now)}</span>}
                                </span>
                            </HoverRow>
                            {opened?.id === m.id && !narrow && (
                                <PointerMenu at={menu.at} label={`Options for ${m.display_name}`} items={items(m)} back={menu.row} onClose={() => setMenu(null)} />
                            )}
                        </li>
                    ))}
                </ul>
            </div>
        );
    return (
        <nav aria-label="Members" class="flex flex-col gap-2 p-2">
            {act.error && <StatusText kind="error" size="xs" role="alert" class="px-2">{act.error}</StatusText>}
            {section('Online', on, false)}
            {section('Offline', off, true)}
            {opened && narrow && (
                <Sheet label={`Options for ${opened.display_name}`} title={<span class="font-semibold">{opened.display_name}</span>} onClose={() => setMenu(null)}>
                    <SheetItems items={items(opened)} picked={() => setMenu(null)} />
                </Sheet>
            )}
        </nav>
    );
}

// Profile shows a member as a card: their banner across its top,
// to its edges, or a band of the theme's quiet color where they have none;
// their picture across the banner's foot, ringed in the card's own color,
// so the two read as one, with actions to its right; under it their
// names, with a crown or a shield for staff, and the badges they show,
// beside the names on a card wide enough and under them on a narrow one;
// then their status, and under a thin line, their bio as text, the
// member's other dens they're in, by the dens list, densList, and every
// den's state, states, and how long they've been in the den. The bio and
// the badges come as the den sends them with the card. In a panel the bio
// runs its full length, which the panel scrolls. Its pictures play while it
// shows, since the member opened it.
// where ends the verified mark's words, naming the den its check is of
// where a pane holds more than one den's accounts. Beside each other den
// the member linked them in stands Separate; onLink, where given, puts
// Link with another account under them.
function Profile({ denID, member, me, online, panel = false, verified = false, where = '', roles = null, densList = null, states = null, onLink, actions, fixed, children }) {
    const [fetched, setBio] = useState(null);
    const [badgesFetched, setBadges] = useState([]);
    const [error, setError] = useState('');
    const [apart, setApart] = useState('');
    // separate takes another den's account out of the person; the dens
    // list changes by itself once the service has.
    async function separate(d) {
        setApart('');
        try {
            await api.post('/api/people/unlink', { den_id: d.den_id, member_id: d.member_id });
        } catch (e) {
            setApart(e.message);
        }
    }
    // fixed, as Edit profile's preview of the card, holds the bio and
    // badges as they're being edited, which nothing fetches.
    const bio = fixed ? fixed.bio : fetched;
    const badges = fixed ? fixed.badges : badgesFetched;
    // A bio usually arrives at once; the dots show only if it's slow.
    const slow = useLater(bio === null && !error, 1000);
    useEffect(() => {
        if (fixed) return;
        api.get(`/api/dens/${denID}/members/${member.id}`).then((p) => {
            setBio(p.bio || '');
            setBadges(p.badges || []);
        }, (e) => setError(e.message));
    }, [member.id, member.display_name, !!fixed]);
    const left = !!member.left_at;
    const shown = shownBadges(badges);
    const customRoles = roleNames(member.role_ids, roles);
    const elsewhere = left || member.id === me?.id ? [] : alsoIn(densList, denID, member.id, states);
    const status = statusShown(member, useStatusClock([member]));
    const ring = panel ? 'bg-base-200' : 'bg-base-100';
    const at = panel ? '-panel' : '';
    return (
        <Shown>
            <div class="@container flex flex-col" data-profile>
                {/* In a card, a sheet on the phone layout, the banner drags it
                    down; beside a DM it's the pane's, which swipes. */}
                <div data-sheet-top={panel ? undefined : ''} class={panel ? '' : 'max-md:touch-none'}>
                    {member.banner?.id ? <Banner denID={denID} image={member.banner} edge /> : <div class="h-16 bg-base-300 @min-[20rem]:h-20" data-no-banner></div>}
                </div>
                <div class={`flex flex-col gap-3 ${panel ? 'px-3 pb-3' : 'px-4 pb-4 md:px-6 md:pb-6'}`}>
                    <div class="-mt-10 flex items-end justify-between gap-2">
                        {/* Positioned, as the banner is, so its ring paints over it. */}
                        <span class={`relative shrink-0 rounded-full p-1 ${ring}`}>
                            <Avatar member={member} size="lg" online={left ? undefined : online} dotRing={panel ? 'ring-base-200' : 'ring-base-100'} />
                        </span>
                        {actions && <div class="flex min-w-0 flex-wrap justify-end gap-2" data-profile-actions>{actions}</div>}
                    </div>
                    <div class="flex flex-col gap-3 @min-[26rem]:flex-row @min-[26rem]:items-start @min-[26rem]:justify-between">
                        <div class="flex min-w-0 flex-col items-start gap-0.5 @min-[26rem]:flex-1">
                            <p class="flex max-w-full items-center gap-0.5 text-lg font-semibold">
                                <Name member={member} class="truncate" />
                                <RoleMark role={member.role} id={`profile-role-${member.id}${at}`} />
                                {verified && <VerifiedMark id={`profile-verified-${member.id}${at}`} name={member.display_name} where={where} />}
                            </p>
                            <p class="max-w-full truncate text-sm text-base-content/70">@{member.username}</p>
                            {status && <p class="mt-1 max-w-full break-words text-sm" data-status>{status}</p>}
                            {customRoles.length > 0 && (
                                <ul class="mt-1.5 flex max-w-full flex-wrap gap-1" aria-label="Roles" data-member-roles>
                                    {customRoles.map((name) => (
                                        <li key={name} class="rounded border border-base-300 bg-base-200 px-1.5 py-0.5 text-xs">{name}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        {shown.length > 0 && (
                            <div class="flex min-w-0 flex-col gap-1 @min-[26rem]:max-w-[55%]">
                                <p class="cursor-default select-none text-xs font-semibold uppercase text-base-content/60">Badges</p>
                                <Badges denID={denID} badges={shown} panel={panel} />
                            </div>
                        )}
                    </div>
                    <div class="flex flex-col gap-2 border-t border-base-300 pt-3">
                        {slow && <span class="loading loading-dots loading-sm"></span>}
                        {bio && (
                            <div class={`break-words text-sm ${panel ? '' : 'max-h-48 overflow-y-auto'}`} data-bio>
                                <Markdown text={bio} me={me} />
                            </div>
                        )}
                        {elsewhere.length > 0 && <AlsoIn dens={elsewhere} onSeparate={separate} />}
                        <ErrorText message={apart} />
                        {onLink && (
                            <div>
                                <Button kind="quiet" size="xs" class="-ml-2" data-link-account onClick={onLink}>Link with another account</Button>
                            </div>
                        )}
                        <p class="flex cursor-default select-none items-center gap-1.5 text-xs text-base-content/60" data-member-since>
                            <CalendarIcon />
                            {left ? `No longer in this den since ${day(member.left_at)}` : `Member since ${day(member.joined_at)}`}
                        </p>
                    </div>
                    <ErrorText message={error} />
                    {children}
                </div>
            </div>
        </Shown>
    );
}

// AlsoIn names the other dens a profile's member is in, by the member's
// own links, on a card and beside a DM, each under its name and its
// address's host, since a den chooses its name, with Separate beside it,
// which takes that den's account out at once. One they've left says so:
// its Separate is the one way to take that account out.
function AlsoIn({ dens, onSeparate }) {
    return (
        <div class="flex flex-col gap-1 text-xs text-base-content/60" data-also-in>
            <span>Also in</span>
            <ul class="flex flex-col gap-1">
                {dens.map((d) => (
                    <li key={d.den_id} class="flex items-center gap-2">
                        <span class="flex min-w-0 flex-1 flex-col">
                            <span class="break-words font-medium text-base-content/80" data-also-in-den={d.den_id}>{d.name}</span>
                            <span class="break-all">{hostOf(d.url)}{d.left ? ' · left this den' : ''}</span>
                        </span>
                        <Button kind="quiet" size="xs" class="shrink-0" data-separate={d.den_id} onClick={() => onSeparate(d)}>Separate</Button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

// offersLink says whether a profile of member, in the den denID, has Link
// with another account: with two or more dens on this device, this one
// among them, for another member still in the den.
function offersLink(densList, denID, member, me) {
    const here = densList?.dens?.find((d) => d.den_id === denID);
    return member.id !== me?.id && !member.left_at && !!here && !isGone(here) && linksAccounts(densList);
}

// ProfilePanel shows the other member of a DM beside it, in the member
// list's place, as the profile card shows them, and
// whether this member verified them, with Compare codes. kept is
// what this member's Dens kept of their identity, null on a den that keeps
// none. expiry is the DM, whose time either member sets, where the
// den keeps one. densList is the dens list, which with states, the dens'
// states by ID, says what other dens they're in, each with Separate, and
// whether Link with another account stands under them, as on the card.
// where, as Profile takes it, names the den of the check.
export function ProfilePanel({ denID, member, me, online, kept, roles, densList, states = null, onCompare, expiry, where = '' }) {
    return (
        <div class="flex flex-col">
            <Profile denID={denID} member={member} me={me} online={online} panel verified={!!kept?.verified} where={where} roles={roles} densList={densList} states={states}
                onLink={offersLink(densList, denID, member, me) ? () => openLinkPicker({ den_id: denID, member_id: member.id }) : null}>
                <CompareCodes member={member} kept={kept} onCompare={onCompare} />
                {expiry && <ExpirySetting denID={denID} channel={expiry} />}
            </Profile>
        </div>
    );
}

// CompareCodes offers to compare codes with a member whose Dens publishes
// an identity, saying where their keys changed since this member
// verified them.
function CompareCodes({ member, kept, onCompare }) {
    if (!kept || !member.identity || member.left_at) return null;
    return (
        <div class="flex flex-col items-start gap-1">
            {kept.held && <StatusText kind="warning">Their keys changed since you compared codes.</StatusText>}
            <Button onClick={() => onCompare(member)}>{kept.verified ? 'Compare codes again' : 'Compare codes'}</Button>
        </div>
    );
}

// ProfileCard shows a member, and what the viewer can do with them, with
// one button standing out: Message, or on the member's own card
// Edit profile, with Notes beside it, which open their notes while
// the den has them for this Dens. The rest is under ⋯. On a wide window it
// opens beside from, the name or picture clicked, with nothing dimmed;
// a phone, or a card with nothing to open beside, keeps a dialog.
// densList is the dens list, which with states, the dens' states by ID,
// says what other dens they're in, each with Separate; with two or more
// dens on this device, this one among them, another member still in the
// den has Link with another account, which opens its picker in the card's
// place. where, as Profile takes it, names the den of the check. blocked
// says the member here blocked them, which puts Unblock in Message's place.
export function ProfileCard({ denID, member, me, role, online, kept, roles, hasRoles = false, densList, states = null, where = '', from, onClose, onMessage, onNotes, onCompare, onEdit, onRemove, onRoles, onBlock, blocked = false }) {
    const narrow = useNarrow();
    const act = useAction();
    const self = member.id === me.id;
    const left = !!member.left_at;
    const linking = offersLink(densList, denID, member, me);

    function setRole(next) {
        act.run(() => api.put(`/api/dens/${denID}/members/${member.id}/role`, { role: next }));
    }

    const run = {
        compare: () => onCompare(member),
        roles: () => onRoles?.(member),
        promote: () => setRole('moderator'),
        demote: () => setRole('member'),
        block: () => onBlock(member),
        remove: () => onRemove(member),
    };
    const more = cardMenu({ self, role, member, kept, roles: hasRoles, blocked }).map((item) => ({
        ...item,
        disabled: act.busy && !['compare', 'roles', 'block'].includes(item.key),
        run: run[item.key],
    }));
    const actions = self ? (
        <>
            <Button kind="primary" onClick={onEdit}>Edit profile</Button>
            {onNotes && <Button data-own-notes onClick={onNotes}>Notes</Button>}
        </>
    ) : (
        (!left || blocked || more.length > 0) && (
            <>
                {blocked && (
                    <Button kind="primary" busy={act.busy} data-unblock={member.id} onClick={() => act.run(() => setBlocked(denID, member.id, false))}>Unblock</Button>
                )}
                {!left && !blocked && <Button kind="primary" onClick={() => onMessage(member)}>Message</Button>}
                {more.length > 0 && <MoreMenu items={more} />}
            </>
        )
    );

    const card = (
        <Profile denID={denID} member={member} me={me} online={online} verified={!self && !!kept?.verified} where={where} roles={roles} densList={densList} states={states}
            actions={actions}
            onLink={linking ? () => {
                onClose();
                openLinkPicker({ den_id: denID, member_id: member.id });
            } : null}>
            <ErrorText message={act.error} />
        </Profile>
    );
    if (!narrow && from?.isConnected) {
        return <ProfilePopover from={from} onClose={onClose}>{card}</ProfilePopover>;
    }
    return <Dialog title="Profile" bare onClose={onClose}>{card}</Dialog>;
}

// CARD_WIDTH is a profile card's width beside what opened it, in pixels.
const CARD_WIDTH = 352;

/** cardAt is where a card of size opens beside from, the box clicked, in
    a window of width and height: to its right, or to its left where only
    that side has room, or else against the window's right edge; its top at
    from's, and up as far as it takes to end inside the window */
export function cardAt(from, size, width, height, gap = 8) {
    let left = from.right + gap;
    if (left + size.width > width - gap) left = from.left - gap - size.width >= gap ? from.left - gap - size.width : width - gap - size.width;
    const top = Math.min(from.top, height - gap - size.height);
    return { left: Math.round(Math.max(gap, left)), top: Math.round(Math.max(gap, top)) };
}

// ProfilePopover holds a profile card beside from, where cardAt says, and
// keeps it there as its bio and badges come in. A press outside it closes
// it, but on from, whose click does; so do Escape and Back, Escape giving
// the focus back to from.
function ProfilePopover({ from, onClose, children }) {
    useLayer(onClose);
    const box = useRef(null);
    const closing = useRef(onClose);
    closing.current = onClose;
    useLayoutEffect(() => {
        const el = box.current;
        const place = () => {
            const at = cardAt(from.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, document.documentElement.clientWidth, innerHeight);
            el.style.left = `${at.left}px`;
            el.style.top = `${at.top}px`;
        };
        place();
        el.focus({ preventScroll: true });
        const watch = new ResizeObserver(place);
        watch.observe(el);
        window.addEventListener('resize', place);
        return () => {
            watch.disconnect();
            window.removeEventListener('resize', place);
        };
    }, [from]);
    useEffect(() => {
        const away = (e) => !box.current?.contains(e.target) && !from.contains(e.target) && closing.current();
        // The press is the card's: its own entry in the history would
        // otherwise hear it again from the window.
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            closing.current();
            if (from.isConnected) from.focus();
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [from]);
    return (
        <div ref={box} role="dialog" aria-label="Profile" tabIndex={-1} data-profile-popover
            class="fixed left-0 top-0 z-50 max-h-[calc(100vh-1rem)] overflow-y-auto overscroll-contain rounded-box border border-base-content/10 bg-base-100 shadow-xl outline-none"
            style={{ width: `${CARD_WIDTH}px` }}>
            {children}
        </div>
    );
}

// MoreMenu is a profile card's ⋯ and the menu of the rest of what the
// member may do, as a message's is, or on the phone layout a
// sheet. Each item is as MenuItems takes it.
function MoreMenu({ items }) {
    return (
        <MenuButton label="More actions" items={items}
            button={{ class: `${buttonClass('quiet')} btn-square`, title: 'More', 'data-profile-more': true, children: '⋯' }} />
    );
}

// Badges shows the badges a member earned and shows, latest first,
// wrapping into as many rows as they take, each with a tip saying what
// it's called, and what event it was for and when. Each takes a
// finger's 44 pixels on a touch screen.
export function Badges({ denID, badges, panel = false }) {
    const tz = zone();
    return (
        <ul class="flex flex-wrap gap-1" aria-label="Badges" data-badges>
            {badges.map((b) => {
                const tip = badgeTip(b, tz);
                return (
                    <li key={b.event_id} class="flex" data-badge={b.event_id}>
                        <Tip id={`badge-${b.event_id}${panel ? '-panel' : ''}`} side="top" label={`Badge: ${b.title}`}
                            trigger={<BadgePicture denID={denID} image={b.image} size="h-8 w-8 pointer-coarse:h-9 pointer-coarse:w-9" />}>
                            <span class="block break-words font-semibold">{tip.title}</span>
                            <span class="block break-words text-xs opacity-80">{tip.line}</span>
                        </Tip>
                    </li>
                );
            })}
        </ul>
    );
}

// BadgePicture shows a badge's picture, square, at a size of the caller's.
// An animated one plays as an emoji does.
export function BadgePicture({ denID, image, size = 'h-8 w-8' }) {
    const how = usePicture(!!image.animated);
    const fit = 'h-full w-full select-none rounded object-cover';
    return (
        <span class={`relative inline-block shrink-0 ${size}`}>
            <Picture how={how} file={fileURL(denID, image.id)} preview={thumbURL(denID, image.id)} cls={fit} />
        </span>
    );
}

// BadgeToggle is one of the member's badges in Edit profile: its
// picture, with an eye at its top right, open while the badge shows on
// their card and struck while it's hidden, which a click or a tap turns.
// Its tip, on a mouse's hover, says what it is.
export function BadgeToggle({ denID, badge, busy, onToggle }) {
    const tip = badgeTip(badge, zone());
    return (
        <button type="button" class={`relative rounded-box p-1.5 hover:bg-base-200 ${badge.hidden ? 'opacity-60' : ''}`} aria-pressed={!badge.hidden}
            aria-label={`Show ${badge.title} on your profile`} disabled={busy} data-badge-toggle={badge.event_id} onClick={() => onToggle(!badge.hidden)}>
            <HoverTip side="top" tip={<><span class="block break-words font-semibold">{tip.title}</span><span class="block break-words text-xs opacity-80">{tip.line}</span></>}>
                <BadgePicture denID={denID} image={badge.image} size="h-10 w-10" />
            </HoverTip>
            <span class="absolute right-0 top-0 rounded-full bg-base-100 p-0.5 text-base-content/80 shadow" data-eye={badge.hidden ? 'off' : 'on'}>
                <EyeIcon off={badge.hidden} />
            </span>
        </button>
    );
}

// Banner shows the wide picture on a profile, or an event's, three
// times as wide as it is high, at its final size before it loads. An
// animated one plays as an avatar does, which in a profile is
// while it shows. One to its box's edges, edge, takes the box's corners.
export function Banner({ denID, image, edge = false }) {
    const how = usePicture(!!image.animated);
    const cover = 'h-full w-full select-none object-cover';
    return (
        <div class={`relative aspect-[3/1] w-full overflow-hidden bg-base-300 ${edge ? '' : 'rounded'}`}>
            <Picture how={how} file={fileURL(denID, image.id)} preview={thumbURL(denID, image.id)} cls={cover} />
        </div>
    );
}

// EditProfile changes the member's own display name, bio and pictures in
// this den, and which of their badges their card shows, which
// takes at once, as a picture does; and, in a den that keeps them,
// nameStyles, how their name shows to everyone. Save stays at its foot,
// and a wide window shows the card beside the fields as others will see
// it, changing as they do.
export function EditProfile({ denID, me, limits, nameStyles = false, statuses = false, onClose }) {
    const narrow = useNarrow();
    const [name, setName] = useState(me.display_name);
    const [style, setStyle] = useState(() => cleanStyle(me.name_style) || {});
    const [bio, setBio] = useState(null);
    // The status as the editor opened, and its end: kept, where it has
    // one, until the member picks another.
    const [had] = useState(() => ({ status: statusShown(me), until: me.status_until || 0 }));
    const [status, setStatus] = useState(had.status);
    const [end, setEnd] = useState(had.status ? (had.until ? 'keep' : 'never') : 'today');
    const [ended] = useState(end);
    const [badges, setBadges] = useState([]);
    const [cropping, setCropping] = useState(null);
    const [storage, setStorage] = useState(null);
    const save = useAction();
    const picture = useAction();
    const turn = useAction();
    const pickAvatar = useRef(null);
    const pickBanner = useRef(null);
    useEffect(() => {
        api.get(`/api/dens/${denID}/members/${me.id}`).then((p) => {
            setBio(p.bio || '');
            setBadges(p.badges || []);
        }, () => setBio(''));
        api.get(`/api/dens/${denID}/storage`).then(setStorage, () => {});
    }, [me.id]);

    // toggle hides a badge from the member's card, or shows it again.
    function toggle(badge, hidden) {
        turn.run(async () => {
            await api.put(`/api/dens/${denID}/me/badges/${badge.event_id}`, { hidden });
            setBadges((list) => list.map((b) => (b.event_id === badge.event_id ? { ...b, hidden } : b)));
        });
    }
    const length = [...(bio || '')].length;

    function pick(shape) {
        return (e) => {
            const file = e.currentTarget.files[0];
            e.currentTarget.value = '';
            if (file) {
                picture.setError('');
                setCropping({ shape, file });
            }
        };
    }

    // savePicture uploads a cropped picture and puts it on the profile; the
    // den deletes the one it replaces, which the upload names, so a member
    // at their limit can still change it. An animated one goes as it
    // is, with the part framed, for the local service to make.
    function savePicture(blob, rect) {
        const { shape } = cropping;
        picture.run(async () => {
            const name = `${shape}.${blob.type === 'image/webp' ? 'webp' : 'png'}`;
            const up = rect
                ? await uploadAnimated(denID, shape, blob, rect, me[shape]?.id)
                : await upload(denID, '', blob, name, undefined, me[shape]?.id).done;
            await api.patch(`/api/dens/${denID}/me`, { [shape]: up.id });
            setCropping(null);
        });
    }

    function removePicture(shape) {
        picture.run(() => api.patch(`/api/dens/${denID}/me`, { [shape]: '' }));
    }

    function submit(e) {
        e.preventDefault();
        save.run(async () => {
            await api.patch(`/api/dens/${denID}/me`, { display_name: name, bio, ...(nameStyles ? { name_style: style } : {}) });
            // A status untouched is left as it is, its end with it.
            const line = status.trim();
            if (statuses && (line !== had.status || (line && end !== ended))) {
                // An end kept that has passed since is today's.
                const until = end !== 'keep' ? statusEnd(end) : had.until > Date.now() ? had.until : statusEnd('today');
                await api.put(`/api/dens/${denID}/me/status`, line ? { status: line, until: until || undefined } : { status: '' });
            }
            onClose();
        });
    }

    const card = { ...me, display_name: name.trim() || me.display_name, name_style: nameStyles ? style : me.name_style,
        ...(statuses ? { status: status.trim(), status_until: 0 } : {}) };
    return (
        <Dialog title="Your profile in this den" onClose={onClose} wide foot={(
            <Actions>
                <SubmitButton busy={save.busy} form="edit-profile">Save</SubmitButton>
                <Button kind="quiet" onClick={onClose}>Cancel</Button>
            </Actions>
        )}>
            <Shown>
                <div class="flex flex-col gap-6 md:flex-row md:items-start">
                    <form id="edit-profile" class="flex min-w-0 flex-1 flex-col gap-2" onSubmit={submit}>
                        <p class="text-sm text-base-content/70">Each den has its own profile.</p>
                        <fieldset class="fieldset">
                            <legend class="fieldset-legend text-sm font-normal">Picture</legend>
                            <div class="flex flex-wrap items-center gap-2">
                                <Avatar member={me} size="lg" />
                                <Button disabled={picture.busy} onClick={() => pickAvatar.current?.click()}>{me.avatar?.id ? 'Change' : 'Add a picture'}</Button>
                                {me.avatar?.id && <Button kind="quiet" disabled={picture.busy} onClick={() => removePicture('avatar')}>Remove</Button>}
                            </div>
                        </fieldset>
                        <fieldset class="fieldset">
                            <legend class="fieldset-legend text-sm font-normal">Banner</legend>
                            {me.banner?.id ? <Banner denID={denID} image={me.banner} /> : <p class="text-sm text-base-content/70">A wide picture across the top of your profile.</p>}
                            <div class="flex flex-wrap gap-2">
                                <Button disabled={picture.busy} onClick={() => pickBanner.current?.click()}>{me.banner?.id ? 'Change' : 'Add a banner'}</Button>
                                {me.banner?.id && <Button kind="quiet" disabled={picture.busy} onClick={() => removePicture('banner')}>Remove</Button>}
                            </div>
                            <input ref={pickAvatar} type="file" accept="image/*" class="hidden" data-picture="avatar" onChange={pick('avatar')} />
                            <input ref={pickBanner} type="file" accept="image/*" class="hidden" data-picture="banner" onChange={pick('banner')} />
                            {!cropping && <ErrorText message={picture.error} />}
                        </fieldset>
                        {badges.length > 0 && (
                            <fieldset class="fieldset">
                                <legend class="fieldset-legend text-sm font-normal">Badges</legend>
                                <ul class="flex flex-wrap gap-1" data-edit-badges>
                                    {badges.map((b) => (
                                        <li key={b.event_id} class="flex">
                                            <BadgeToggle denID={denID} badge={b} busy={turn.busy} onToggle={(hidden) => toggle(b, hidden)} />
                                        </li>
                                    ))}
                                </ul>
                                <p class="text-sm text-base-content/70">Your profile shows those with the eye open.</p>
                                <ErrorText message={turn.error} />
                            </fieldset>
                        )}
                        <Field label="Display name">
                            <TextInput value={name} onInput={setName} required maxlength="32" />
                        </Field>
                        {nameStyles && <NameStyleFields me={me} name={name} style={style} onChange={setStyle} />}
                        {statuses && (
                            <Field label="Status" hint="Everyone in this den sees it under your name.">
                                <TextInput value={status} onInput={setStatus} maxlength={String(MAX_STATUS)} data-status-text />
                            </Field>
                        )}
                        {statuses && status.trim() && (
                            <Field label="Clear after">
                                <select class="select w-full" value={end} data-status-end onChange={(e) => setEnd(e.currentTarget.value)}>
                                    {ended === 'keep' && <option value="keep">{statusEndText(had.until)}</option>}
                                    {STATUS_ENDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                                </select>
                            </Field>
                        )}
                        <Field label="About you" hint={`Up to ${MAX_BIO} characters. The same formatting as messages works here.`}>
                            {/* The form shows at once; only the bio waits for the den. */}
                            <textarea class="textarea w-full" rows="4" value={bio ?? ''} disabled={bio === null}
                                placeholder={bio === null ? 'Loading…' : ''} onInput={(e) => setBio(e.currentTarget.value)}></textarea>
                        </Field>
                        {length > MAX_BIO - 50 && (
                            <p class={`cursor-default select-none text-right text-xs ${length > MAX_BIO ? 'text-error' : 'text-base-content/60'}`}>
                                {length} / {MAX_BIO}
                            </p>
                        )}
                        <ErrorText message={save.error} />
                        {storage && limits?.member_storage > 0 && (
                            <p class="cursor-default select-none text-xs text-base-content/60">
                                Your files here take {formatSize(storage.used)} of the {formatSize(limits.member_storage)} each member can use.
                            </p>
                        )}
                    </form>
                    {/* The card as others will see it, held in view while the fields scroll. */}
                    {!narrow && (
                        <aside class="sticky top-0 w-80 shrink-0" aria-label="Your profile, as others see it" data-profile-preview>
                            <PreviewFrame>
                                <Profile denID={denID} member={card} me={me} fixed={{ bio: bio ?? '', badges }} />
                            </PreviewFrame>
                        </aside>
                    )}
                </div>
                {cropping && (
                    <CropDialog file={cropping.file} shape={cropping.shape} busy={picture.busy} error={picture.error}
                        onCrop={savePicture} onClose={() => setCropping(null)} />
                )}
            </Shown>
        </Dialog>
    );
}

// The colors a name starts from as the member turns them on.
const NAME_FROM = '#4f8ff7';
const NAME_TO = '#c05bf0';

// NameStyleFields takes how the member's name shows to everyone:
// a font of the page's, each a tile in its own face, and its color, none,
// one, or two for a gradient. Over them the name shows as it will on
// this theme, whatever the member's own Name styles says.
function NameStyleFields({ me, name, style, onChange }) {
    const mode = style.color2 ? 'gradient' : style.color ? 'solid' : 'none';
    // set changes parts of the style; one set to '' leaves it.
    const set = (changes) => onChange(Object.fromEntries(Object.entries({ ...style, ...changes }).filter(([, v]) => v)));
    function pick(next) {
        const color = next === 'none' ? '' : style.color || NAME_FROM;
        set({ color, color2: next === 'gradient' ? style.color2 || NAME_TO : '' });
    }
    const tile = 'flex min-h-9 cursor-pointer items-center justify-center rounded-field bg-base-200 px-2 py-1 text-center hover:bg-base-300 has-[:checked]:ring-2 has-[:checked]:ring-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary pointer-coarse:min-h-11';
    return (
        <fieldset class="fieldset" data-name-style>
            <legend class="fieldset-legend text-sm font-normal">Name style</legend>
            <div class="flex min-w-0 items-center gap-2 rounded-box bg-base-200 px-3 py-2 text-base" data-name-preview>
                <Avatar member={me} size="sm" />
                <Name member={{ ...me, display_name: name.trim() || me.display_name, name_style: style }} always class="truncate font-semibold" />
            </div>
            <div role="radiogroup" aria-label="Font" class="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-1.5 text-sm" data-name-fonts>
                {[['', 'Default'], ...FONTS].map(([font, label]) => (
                    <label key={font} class={tile}>
                        <input type="radio" name="name-font" class="sr-only" value={font} checked={(style.font || '') === font} onChange={() => set({ font })} />
                        <span class="truncate" style={font ? { fontFamily: fontFamily(font) } : undefined}>{label}</span>
                    </label>
                ))}
            </div>
            <p class="label whitespace-normal">Latin letters only. Others keep the page's font.</p>
            <div class="text-sm">
                <Choices label="Color" name="name-color" data="data-name-color" choice={mode} onPick={pick}
                    choices={[['none', 'Default'], ['solid', 'Solid'], ['gradient', 'Gradient']]} />
            </div>
            {mode !== 'none' && (
                <div role="group" aria-label="Colors" class="flex flex-col gap-2">
                    <ColorField label={mode === 'gradient' ? 'From' : 'Color'} value={style.color} onChange={(color) => set({ color })} />
                    {mode === 'gradient' && <ColorField label="To" value={style.color2} onChange={(color2) => set({ color2 })} />}
                </div>
            )}
            {mode !== 'none' && <p class="label whitespace-normal">It may lighten or darken to read on other themes.</p>}
        </fieldset>
    );
}

const WINDOWS = [
    [0, 'Nothing'],
    [3600, 'The last hour'],
    [86400, 'The last day'],
    [7 * 86400, 'The last week'],
];

/** setBlocked blocks a member of a den for the member here alone, or
    unblocks them, and with them each account the member linked with theirs */
export const setBlocked = (denID, id, on) => api.put(`/api/dens/${denID}/members/${id}/blocked`, { on });

// BlockMember asks before a member is blocked, saying what goes, and that
// they aren't told; linked, the dens they're blocked in too.
export function BlockMember({ denID, member, linked = [], onClose }) {
    const act = useAction();
    return (
        <Dialog title={`Block @${member.username}?`} onClose={onClose} data-block-dialog="">
            <div class="flex flex-col gap-2 text-sm">
                <p>You won't see their messages or DMs, hear them in calls or get notifications from them.</p>
                {linked.length > 0 && <p data-block-linked>This blocks them in every den you linked them in.</p>}
                <p>They aren't told, and can still read what you post in channels.</p>
                <p>Unblock brings back what they sent meanwhile.</p>
            </div>
            <ErrorText message={act.error} />
            <Actions>
                <Button kind="danger" filled busy={act.busy} onClick={() => act.run(async () => {
                    await setBlocked(denID, member.id, true);
                    onClose();
                })}>
                    Block
                </Button>
                <Button kind="quiet" onClick={onClose}>Cancel</Button>
            </Actions>
        </Dialog>
    );
}

// RemoveMember takes someone out of the den, and can ban them. Someone who
// already left can still be banned.
export function RemoveMember({ denID, member, onClose }) {
    const left = !!member.left_at;
    const [ban, setBan] = useState(left);
    const [span, setSpan] = useState(0);
    const [revoke, setRevoke] = useState(left);
    const act = useAction();

    function submit(e) {
        e.preventDefault();
        act.run(async () => {
            await api.post(`/api/dens/${denID}/members/${member.id}/remove`, { ban, delete_messages: span, revoke_invite: revoke });
            onClose();
        });
    }

    return (
        <Dialog title={left || ban ? `Ban @${member.username}` : `Remove @${member.username}`} onClose={onClose}>
            <form class="flex flex-col gap-3" onSubmit={submit}>
                <p class="text-sm">
                    {left
                        ? 'They already left. A ban keeps their username from coming back.'
                        : "They're signed out of this den at once, on every device. Their messages stay unless you delete them below."}
                </p>
                {!left && (
                    <label class="label gap-2 whitespace-normal">
                        <input type="checkbox" class="checkbox checkbox-sm" checked={ban} onChange={(e) => {
                            setBan(e.currentTarget.checked);
                            setRevoke(e.currentTarget.checked);
                        }} />
                        Ban: don't let @{member.username} back in
                    </label>
                )}
                <Field label="Delete their messages from" hint="Their direct messages too, which go unread.">
                    <select class="select w-full" value={span} onChange={(e) => setSpan(Number(e.currentTarget.value))}>
                        {WINDOWS.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}
                    </select>
                </Field>
                <label class="label gap-2 whitespace-normal">
                    <input type="checkbox" class="checkbox checkbox-sm" checked={revoke} onChange={(e) => setRevoke(e.currentTarget.checked)} />
                    Revoke the invite they joined with, if others can still use it
                </label>
                <p class="text-xs text-base-content/70">
                    {ban
                        ? 'A ban keeps this username out, but anyone with a valid invite can still join under a new name, so share invites with care.'
                        : 'They can come back if someone invites them again.'}
                </p>
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton kind="danger" filled busy={act.busy}>{ban ? 'Ban' : 'Remove'}</SubmitButton>
                    <Button kind="quiet" onClick={onClose}>Cancel</Button>
                </Actions>
            </form>
        </Dialog>
    );
}
