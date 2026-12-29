// The store of every den's state: one list, a state a den, each den's
// events to its own, and the reloads' races, which Chat held for one den.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDens } from '../src/chat/denstore.js';

const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(cond, what) {
    for (let i = 0; i < 400; i++) {
        if (cond()) return;
        await settle();
    }
    throw new Error(`timed out waiting for ${what}`);
}

// service stands in for the local service: get answers a path once the
// test says so, and hear sends the stream's messages.
function service() {
    const asked = [];
    const s = {
        asked,
        listener: null,
        get(path) {
            let answer;
            const promise = new Promise((resolve, reject) => {
                answer = { resolve, reject };
            });
            asked.push({ path, ...answer, done: false });
            return promise;
        },
        onEvent(fn) {
            s.listener = fn;
            return () => {
                s.listener = null;
            };
        },
        // answer settles the oldest request for path still out.
        async answer(path, body) {
            const a = asked.find((x) => x.path === path && !x.done);
            assert.ok(a, `a request for ${path}`);
            a.done = true;
            if (body instanceof Error) a.reject(body);
            else a.resolve(body);
            await settle();
        },
        out: (path) => asked.filter((x) => x.path === path && !x.done).length,
        count: (path) => asked.filter((x) => x.path === path).length,
        hear: (msg) => s.listener(msg),
    };
    return s;
}

const status = (id, more = {}) => ({ den_id: id, name: `Den ${id}`, state: 'connected', role: 'member', url: `https://${id}.example`, ...more });
const list = (version, ...dens) => ({ epoch: 'e', version, dens, sign_ins: [], hosting: {} });
const view = (id, more = {}) => ({
    ...status(id), me: { id: '1' }, members: [{ id: '1' }, { id: '2' }], groups: [], online: ['1'], calls: [], events: [], collections: [],
    channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, { id: '40', kind: 'dm', members: ['1', '2'] }],
    read_states: [{ channel_id: '10', mention_count: 0 }, { channel_id: '40', mention_count: 0 }],
    ...more,
});
const batch = (den, events, more = {}) => ({ t: 'den', d: { den, events, ...more } });
const call = (channel, ...ids) => ({ t: 'voice.state', d: { calls: [{ channel_id: channel, members: ids.map((id) => ({ id })) }] } });

async function started(...ids) {
    const svc = service();
    const store = createDens({ get: svc.get, onEvent: svc.onEvent, delay: 1 });
    store.start();
    svc.hear({ t: 'dens', d: list(1, ...ids.map((id) => status(id))) });
    await svc.answer('/api/dens', list(1, ...ids.map((id) => status(id))));
    return { svc, store };
}

test("the list is in before any den's state, and each den's state loads on its own as the den joins it", async () => {
    const svc = service();
    const store = createDens({ get: svc.get, onEvent: svc.onEvent, delay: 1 });
    assert.equal(store.list(), null);
    store.start();
    assert.equal(svc.count('/api/dens'), 1, 'the list over plain HTTP too, for a socket that opens late');
    svc.hear({ t: 'dens', d: list(1, status('a'), status('b')) });
    assert.deepEqual(store.list().dens.map((d) => d.den_id), ['a', 'b'], 'the list alone is enough to draw from');
    assert.equal(store.den('a').view, null);
    assert.equal(store.den('a').loaded, false);
    assert.equal(svc.out('/api/dens/a/state'), 1);
    assert.equal(svc.out('/api/dens/b/state'), 1);
    await svc.answer('/api/dens/b/state', view('b'));
    assert.equal(store.den('b').view.name, 'Den b');
    assert.equal(store.den('b').loaded, true);
    assert.equal(store.den('a').view, null, 'a den still out holds nothing back');
    await svc.answer('/api/dens/a/state', new Error('The den did not answer.'));
    assert.equal(store.den('a').error, 'The den did not answer.');
    assert.equal(store.den('a').loaded, true, 'a load that failed came back too');
    assert.equal(store.den('zz').loaded, false, 'a den the list never held');
    store.stop();
});

test("a den's events change its state alone, and tell its watchers alone", async () => {
    const { svc, store } = await started('a', 'b');
    await svc.answer('/api/dens/a/state', view('a'));
    await svc.answer('/api/dens/b/state', view('b'));
    const told = [];
    store.watch((id) => told.push(id));
    const b = store.den('b');
    svc.hear(batch('a', [
        { t: 'presence', d: { online: ['2'] } },
        call('20', '2'),
        { t: 'typing', d: { channel_id: '10', member_id: '2' } },
        { t: 'device.added', d: { label: 'Phone' } },
        { t: 'identities', d: { 2: { verified: true } } },
        { t: 'blocked', d: ['2'] },
    ], { reads: [{ channel_id: '10', mention_count: 3, last_message_id: '9' }] }));
    const a = store.den('a');
    assert.deepEqual([...a.online], ['1', '2']);
    assert.deepEqual(a.view.calls.map((c) => c.channel_id), ['20']);
    assert.deepEqual([...a.typing.get('10').keys()], ['2']);
    assert.equal(a.newDevice.label, 'Phone');
    assert.equal(a.view.identities[2].verified, true);
    assert.deepEqual(a.view.blocked, ['2']);
    assert.equal(a.view.read_states.find((r) => r.channel_id === '10').mention_count, 3);
    assert.equal(store.den('b'), b, 'the other den holds the same object, so nothing of its draws again');
    assert.deepEqual([...new Set(told)], ['a']);
    svc.hear(batch('a', [{ t: 'message.created', d: { channel_id: '10', author_id: '2' } }]));
    assert.equal(store.den('a').typing.size, 0, 'a message ends its author typing');
    svc.hear(batch('zz', [call('20', '2')]));
    svc.hear({ t: 'keys', d: {} });
    store.stop();
});

test('an event that comes while a reload is out goes again on top of it, a den at a time', async () => {
    const { svc, store } = await started('a', 'b');
    // Both dens' first loads are out, and the service took their snapshots
    // before these.
    svc.hear(batch('a', [call('20', '2'), { t: 'presence', d: { online: ['2'] } }], { reads: [{ channel_id: '40', mention_count: 2, last_message_id: '9', last_message_at: 5 }] }));
    svc.hear(batch('b', [call('30', '3')]));
    svc.hear({ t: 'dens', d: list(2, status('a', { state: 'offline', error: 'No route.' }), status('b')) });
    await svc.answer('/api/dens/a/state', view('a'));
    assert.deepEqual(store.den('a').view.calls.map((c) => c.channel_id), ['20']);
    assert.deepEqual([...store.den('a').online], ['1', '2']);
    assert.equal(store.den('a').view.state, 'offline', "the den's status, newer than the snapshot");
    assert.deepEqual(store.den('a').view.read_states.find((r) => r.channel_id === '40'), { channel_id: '40', mention_count: 2, last_message_id: '9', last_message_at: 5 },
        'and what the service counted since, with when the newest message came');
    await svc.answer('/api/dens/b/state', view('b'));
    assert.deepEqual(store.den('b').view.calls.map((c) => c.channel_id), ['30'], "and nothing of the other den's");
    store.stop();
});

test('a reload that lands after a newer one is dropped', async () => {
    const { svc, store } = await started('a');
    await svc.answer('/api/dens/a/state', view('a'));
    store.reload('a');
    store.reload('a');
    const [, older, newer] = svc.asked.filter((x) => x.path === '/api/dens/a/state');
    newer.done = true;
    newer.resolve(view('a', { name: 'Newer' }));
    await settle();
    older.done = true;
    older.resolve(view('a', { name: 'Older' }));
    await settle();
    assert.equal(store.den('a').view.name, 'Newer');
    store.stop();
});

test('a reset and a change of what a den holds reload that den alone, once for a burst, and a reconnect reloads every den', async () => {
    const { svc, store } = await started('a', 'b');
    await svc.answer('/api/dens/a/state', view('a'));
    await svc.answer('/api/dens/b/state', view('b'));
    svc.hear(batch('a', [{ t: 'channel.created', d: {} }, { t: 'member.updated', d: {} }]));
    svc.hear(batch('a', [], { reset: true }));
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 2, 'one reload for the burst');
    assert.equal(svc.count('/api/dens/b/state'), 1);
    await svc.answer('/api/dens/a/state', view('a', { name: 'Renamed' }));
    assert.equal(store.den('a').view.name, 'Renamed');
    svc.hear({ t: 'reconnected' });
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 3);
    assert.equal(svc.count('/api/dens/b/state'), 2);
    store.stop();
});

test('a den that leaves the list goes with what was out for it, and an older list is passed over', async () => {
    const { svc, store } = await started('a', 'b');
    await svc.answer('/api/dens/a/state', view('a'));
    const told = [];
    store.watch((id) => told.push(id));
    svc.hear({ t: 'dens', d: list(3, status('a')) });
    assert.deepEqual(store.list().dens.map((d) => d.den_id), ['a']);
    assert.ok(told.includes('b'), 'its watchers hear it went');
    await svc.answer('/api/dens/b/state', view('b'));
    assert.equal(store.den('b').view, null, 'its late answer lands on nothing');
    svc.hear({ t: 'dens', d: list(2, status('a'), status('b')) });
    assert.deepEqual(store.list().dens.map((d) => d.den_id), ['a'], 'an older list');
    svc.hear({ t: 'dens', d: { ...list(1, status('a'), status('c')), epoch: 'f' } });
    assert.deepEqual(store.list().dens.map((d) => d.den_id), ['a', 'c'], 'a service started again counts from the start');
    assert.equal(svc.out('/api/dens/c/state'), 1);
    store.stop();
});

test("a stopped store hears nothing more, and leaves no timer running", async () => {
    const { svc, store } = await started('a');
    await svc.answer('/api/dens/a/state', view('a'));
    svc.hear(batch('a', [{ t: 'typing', d: { channel_id: '10', member_id: '2' } }, { t: 'channel.created', d: {} }, { t: 'device.added', d: { label: 'Phone' } }]));
    store.stop();
    assert.equal(svc.listener, null);
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 1, 'the reload it was about to make');
});

test("a list that says nothing new of a den leaves what the store holds of it the same object", async () => {
    const { svc, store } = await started('a', 'b');
    await svc.answer('/api/dens/a/state', view('a'));
    await svc.answer('/api/dens/b/state', view('b'));
    const a = store.den('a');
    const b = store.den('b');
    const told = [];
    store.watch((id) => told.push(id));
    // The list comes again as a den's counts change, which its state
    // doesn't hold.
    svc.hear({ t: 'dens', d: list(2, status('a'), status('b', { unread: 3, mentions: 1, dm_unread: 1 })) });
    assert.equal(store.list().dens[1].unread, 3);
    assert.ok(store.den('a') === a && store.den('b') === b, "neither den's state draws again");
    assert.deepEqual(told, [''], 'the list alone changed');
    svc.hear({ t: 'dens', d: list(3, status('a'), status('b', { name: 'Renamed', icon: '77' })) });
    assert.ok(store.den('a') === a, "another den's new name is not this one's change");
    assert.equal(store.den('b').view.name, 'Renamed');
    assert.equal(store.den('b').view.icon, '77', "the icon is the list's, which comes as this device's copy lands");
    assert.deepEqual(told, ['', '', 'b']);
    store.stop();
});

test("a den whose load failed is asked again as it's shown, on a reconnect and on a reset", async () => {
    const { svc, store } = await started('a', 'b');
    await svc.answer('/api/dens/b/state', view('b'));
    store.retry('a');
    assert.equal(svc.count('/api/dens/a/state'), 1, 'its first load is still out');
    await svc.answer('/api/dens/a/state', new Error('The den did not answer.'));
    assert.equal(store.den('a').error, 'The den did not answer.');
    store.retry('b');
    store.retry('zz');
    assert.equal(svc.count('/api/dens/b/state'), 1, 'a den that loaded is left alone');
    store.retry('a');
    assert.equal(svc.count('/api/dens/a/state'), 2, 'shown');
    store.retry('a');
    assert.equal(svc.count('/api/dens/a/state'), 2, 'once, while that one is out');
    await svc.answer('/api/dens/a/state', new Error('Still nothing.'));
    assert.equal(store.den('a').error, 'Still nothing.');
    assert.equal(store.den('a').view, null);

    svc.hear({ t: 'reconnected' });
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 3, 'a reconnect');
    await svc.answer('/api/dens/a/state', new Error('No.'));
    await svc.answer('/api/dens/b/state', view('b'));
    svc.hear(batch('a', [], { reset: true }));
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 4, 'a reset, which a den sends as it becomes ready');
    await svc.answer('/api/dens/a/state', view('a'));
    assert.equal(store.den('a').error, '');
    assert.equal(store.den('a').view.name, 'Den a');
    store.retry('a');
    assert.equal(svc.count('/api/dens/a/state'), 4);

    // A reload that fails leaves the state it had, with why, and is
    // asked again the same way.
    store.reload('a');
    await svc.answer('/api/dens/a/state', new Error('Lost it.'));
    assert.equal(store.den('a').error, 'Lost it.');
    assert.equal(store.den('a').view.name, 'Den a');
    store.retry('a');
    assert.equal(svc.count('/api/dens/a/state'), 6);
    await svc.answer('/api/dens/a/state', view('a'));
    assert.equal(store.den('a').error, '');
    store.stop();
});

test('a reload made now takes the place of the one a change was waiting to make', async () => {
    const { svc, store } = await started('a');
    await svc.answer('/api/dens/a/state', view('a'));
    svc.hear(batch('a', [{ t: 'channel.created', d: {} }]));
    store.reload('a');
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 2, "its snapshot holds the change, so the wait's reload is not made");
    svc.hear(batch('a', [{ t: 'channel.updated', d: {} }]));
    await settle(20);
    assert.equal(svc.count('/api/dens/a/state'), 3, 'a change that comes while it is out is fetched after it');
    store.stop();
});

test("a new device's notice is stamped as it comes, and goes a minute later whichever den shows, or as it's dismissed", async () => {
    const svc = service();
    let clock = 1000;
    // A minute, shortened.
    const store = createDens({ get: svc.get, onEvent: svc.onEvent, delay: 1, deviceShown: 300, now: () => clock });
    store.start();
    svc.hear({ t: 'dens', d: list(1, status('a'), status('b')) });
    await svc.answer('/api/dens', list(1, status('a'), status('b')));
    await svc.answer('/api/dens/a/state', view('a'));
    await svc.answer('/api/dens/b/state', view('b'));
    const b = store.den('b');
    svc.hear(batch('a', [{ t: 'device.added', d: { label: 'Phone' } }]));
    assert.deepEqual(store.den('a').newDevice, { label: 'Phone', at: 1000 });
    const told = [];
    store.watch((id) => told.push(id));
    await until(() => !store.den('a').newDevice, 'the notice gone');
    assert.deepEqual(told, ['a'], 'its den is told');
    assert.ok(store.den('b') === b);

    svc.hear(batch('a', [{ t: 'device.added', d: { label: 'Laptop' } }]));
    store.dismissDevice('a');
    assert.equal(store.den('a').newDevice, null, 'dismissed');
    // A later device's minute is its own: the one before it doesn't end
    // it early.
    clock = 2000;
    svc.hear(batch('a', [{ t: 'device.added', d: { label: 'Tablet' } }]));
    await settle(200);
    clock = 2200;
    svc.hear(batch('a', [{ t: 'device.added', d: { label: 'Watch' } }]));
    await settle(200);
    assert.deepEqual(store.den('a').newDevice, { label: 'Watch', at: 2200 }, "past the first's minute, within its own");
    await until(() => !store.den('a').newDevice, 'the notice gone');

    // A den that leaves takes its notice with it.
    svc.hear(batch('b', [{ t: 'device.added', d: { label: 'Phone' } }]));
    svc.hear({ t: 'dens', d: list(2, status('a')) });
    assert.equal(store.den('b').newDevice, null);
    store.stop();
});
