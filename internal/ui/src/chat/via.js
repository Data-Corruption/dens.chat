// The den a conversation's next message goes through, which its box names.
// One conversation can hold one person's DMs in several dens, and a den
// that gave a member new keys can have put an account of its own among
// them, so which den takes the next message is the member's to see and to
// choose, and these rules are what keeps it so:
//
//   - It starts at the den the newest message came through.
//   - While the box holds nothing and the member picked no den, it follows
//     the den of each message that arrives, and starts again as a den
//     joins the conversation.
//   - It never moves under what the box holds: not for a message that
//     arrives, and not for a den that goes offline, stops taking messages
//     or leaves the conversation.
//   - Anything else that moves it is the member's click: a pick in the
//     box's menu, or Reply on a message, which goes to its message's den.
//   - A reply and files are one den's, so no pick moves the box off them.
//
// A box whose den left the conversation with something in it is stranded:
// nothing sends until the member picks a den. A den whose thread is another
// channel now, as when the person's account there changed, left and joined:
// what the box held was for the channel that went. It's kept apart from
// the pane so the page's tests check each rule alone.

import { saneAt } from './threads.js';

const channelOf = (t) => t?.channel?.id || '';
const threadOf = (threads, den) => threads.find((t) => t.den === den);
const same = (via, t) => !!t && t.den === via.den && channelOf(t) === via.channel;
const to = (t) => ({ den: t?.den || '', channel: channelOf(t) });

// startThread is the thread the newest message came through, by each den's
// sane time for its thread's last message, lastAt; with no time to go by,
// the one of the den the address names, at, or the first.
function startThread(threads, at, now) {
    let best;
    let sent = 0;
    for (const t of threads) {
        const s = saneAt(t.lastAt, now);
        if (s > sent) {
            best = t;
            sent = s;
        }
    }
    return best || threadOf(threads, at) || threads[0];
}

// viaStart is the box as a conversation opens: threads are its dens, each
// { den, channel, lastAt }, and at the den its address names. The box
// holds its den and that den's channel, picked says the member chose it,
// and stranded that it left with the box holding something.
export function viaStart(threads, at, now = Date.now()) {
    return { ...to(startThread(threads, at, now)), picked: false, stranded: false };
}

// viaArrived takes a message that arrived through den while the pane
// shows: the box follows it only while it holds nothing, holding, and the
// member picked no den.
export function viaArrived(via, den, threads, holding) {
    const t = threadOf(threads, den);
    if (via.picked || via.stranded || holding || !t || same(via, t)) return via;
    return { ...via, ...to(t) };
}

// viaPicked takes the member's pick in the box's menu. bound says the box
// holds a reply or files, which are their den's and go nowhere else, so
// the pick is refused; a stranded box takes any pick, and the pane drops
// what was the departed den's.
export function viaPicked(via, den, threads, bound) {
    const t = threadOf(threads, den);
    if (!t) return via;
    if (!via.stranded && bound && !same(via, t)) return via;
    return { ...to(t), picked: true, stranded: false };
}

// mayReply says whether Reply may open on a message of den: a reply goes
// to its message's den, which files already in the box for another den
// can't follow, and a stranded box picks its den first.
export function mayReply(via, den, files) {
    return !via.stranded && (den === via.den || !files);
}

// viaReplied takes the member's Reply on a message of den, which moves the
// box there, as a pick does.
export function viaReplied(via, den, threads, files) {
    const t = threadOf(threads, den);
    if (!t || !mayReply(via, den, files) || same(via, t)) return via;
    return { ...to(t), picked: true, stranded: false };
}

// viaThreads takes the conversation's dens as they are now, as a den's
// thread joins or leaves. A box whose thread stays is as it was. One whose
// thread left starts again while it holds nothing, and otherwise is
// stranded there, never moved; the thread coming back ends that, and its
// den coming back on another channel doesn't.
export function viaThreads(via, threads, at, holding, now = Date.now()) {
    if (same(via, threadOf(threads, via.den))) return via.stranded ? { ...via, stranded: false } : via;
    if (!holding) return viaStart(threads, at, now);
    return via.stranded ? via : { ...via, stranded: true };
}

// viaJoined takes a den joining the conversation, as one whose state lands
// after the pane opened: an empty box the member never aimed starts again,
// since the newest message may have come through that den.
export function viaJoined(via, threads, at, holding, now = Date.now()) {
    if (via.picked || via.stranded || holding) return via;
    const t = startThread(threads, at, now);
    return !t || same(via, t) ? via : { ...via, ...to(t) };
}

// viaEmptied takes the box holding nothing again: a stranded one starts
// again.
export function viaEmptied(via, threads, at, now = Date.now()) {
    return via.stranded ? viaStart(threads, at, now) : via;
}

// viaSends says whether the box may send: it names a den of the
// conversation.
export const viaSends = (via) => !!via.den && !via.stranded;
