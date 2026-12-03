// The DMs place's list, worked out without drawing it: every den's DMs in
// one list, the most recently active first, each row with its den; a row
// of notes a den; which dens' personal collections the one Collections row
// leads to; and what stands in for a den whose DMs aren't known.

import { compareIds } from '../core/ids.js';
import { isGone } from '../core/tile.js';
import { isNotes, isPrivate, ownNotes } from '../private/private.js';
import { COLLECTIONS } from './collections.js';

// The time a read state's last message was sent, or 0 where the den said
// none, or nothing a sort can use.
const sentAt = (r) => (Number.isFinite(r?.last_message_at) && r.last_message_at > 0 ? r.last_message_at : 0);

// dmRows is what the DMs place lists, from the dens list and what the
// store holds of each den, by its ID. rows are the DMs of the dens whose
// state is in, newest first by last_message_at, a den that sends none
// after those that do, in its own order; one closed keeps out unless it's
// the one open, { den, id }. notes is a row for each den that keeps them,
// its channel null until the den makes it. collections are the dens whose
// personal collections the Collections row leads to. keys are the dens
// connected with no DM recovery key on this device. lines say what the
// rows may lack, a den each: its state on its way ('loading'), not fetched
// ('failed', with why), in with nothing to list while the den isn't
// connected ('away'), where the page can't tell no DMs from none kept on
// this device, or a den that let this device go ('gone'), which lists
// nothing.
export function dmRows(dens, states, open = null) {
    const rows = [];
    const notes = [];
    const lines = [];
    const collections = [];
    const keys = dens.filter((d) => d.state === 'connected' && d.seal === false);
    dens.forEach((d, order) => {
        if (isGone(d)) return lines.push({ den: d, why: 'gone' });
        const s = states.get(d.den_id);
        if (!s?.loaded) return lines.push({ den: d, why: 'loading' });
        if (!s.view) return lines.push({ den: d, why: 'failed', error: s.error });
        const view = s.view;
        if (view.channels.length === 0 && view.state !== 'connected') return lines.push({ den: d, why: 'away' });
        const reads = new Map(view.read_states.map((r) => [r.channel_id, r]));
        const members = new Map(view.members.map((m) => [m.id, m]));
        if (view.has_notes) notes.push({ den: d, channel: ownNotes(view) });
        if (view.has_collections) collections.push(d);
        for (const c of view.channels) {
            const r = reads.get(c.id);
            const here = open?.den === d.den_id && open.id === c.id;
            if (!isPrivate(c) || isNotes(c) || (r?.closed && !here)) continue;
            rows.push({
                key: `${d.den_id}:${c.id}`, den: d, channel: c, read: r, order,
                partner: members.get(c.members.find((id) => id !== view.me.id)) || null,
                at: sentAt(r), away: view.state !== 'connected',
            });
        }
        return undefined;
    });
    rows.sort((a, b) => b.at - a.at || a.order - b.order ||
        compareIds(b.read?.last_message_id, a.read?.last_message_id) || compareIds(b.channel.id, a.channel.id));
    return { rows, notes, collections, keys, lines };
}

// stepInDMs is the conversation before (delta below 0) or after the one
// open, { den, id }, in the order the list draws them, the notes and then
// the DMs, as { den, id }; null at an end, and with nothing of the list's
// open. Notes a den hasn't made yet have nothing to step to.
export function stepInDMs(dens, states, open, delta) {
    if (!open) return null;
    const { rows, notes } = dmRows(dens, states, open);
    const order = [...notes.filter((n) => n.channel), ...rows].map((r) => ({ den: r.den.den_id, id: r.channel.id }));
    const at = order.findIndex((o) => o.den === open.den && o.id === open.id);
    return (at >= 0 && order[at + Math.sign(delta)]) || null;
}

// collectionsDen is the den the Collections row opens, of those dmRows
// gives: the one whose collections showed last, while it still has them,
// else the first; '' with none.
export function collectionsDen(collections, last) {
    return (collections.find((d) => d.den_id === last) || collections[0])?.den_id || '';
}

// placeOf says where what a den's address names shows: 'dms' for a DM, the
// notes or the member's own collections, 'den' for anything else of the
// den's, and '' for a channel's ID while the den's state, which alone says
// what kind it is, isn't in.
export function placeOf(view, channelID) {
    if (channelID === COLLECTIONS) return 'dms';
    if (!/^[0-9]+$/.test(channelID)) return 'den';
    if (!view) return '';
    return isPrivate(view.channels.find((c) => c.id === channelID)) ? 'dms' : 'den';
}
