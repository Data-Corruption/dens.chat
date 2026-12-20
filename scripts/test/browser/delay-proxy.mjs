// Stands between the members' clients and the den, as a den some way off
// would be: every byte waits DELAY ms on its way, in each direction, and
// arrives in the order it was sent. The feel check's den is behind it, so
// a member's own message takes a round trip of twice that to come back.
// It's a process of its own on a port of its own: the container's loopback,
// which every instance shares, is never slowed, and a check that dies
// leaves nothing delayed but this, which the next check's start ends.
//
//   ./node browser/delay-proxy.mjs LISTEN_PORT DEN_PORT DELAY

import net from 'node:net';

const [, , listen, den, delay] = process.argv;
const wait = Number(delay);

// late passes what one side sends to the other after the wait, a queue a
// direction: timers of one length fire in the order they were set, but a
// queue says so.
function late(from, to) {
    const queue = [];
    const next = () => {
        const fn = queue.shift();
        fn();
    };
    const after = (fn) => {
        queue.push(fn);
        setTimeout(next, wait);
    };
    from.on('data', (chunk) => after(() => to.writable && to.write(chunk)));
    from.on('end', () => after(() => to.end()));
}

net.createServer({ allowHalfOpen: true }, (client) => {
    const upstream = net.connect({ port: Number(den), host: '127.0.0.1', allowHalfOpen: true });
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    late(client, upstream);
    late(upstream, client);
    const drop = () => {
        client.destroy();
        upstream.destroy();
    };
    for (const s of [client, upstream]) s.on('error', drop);
}).listen(Number(listen), '127.0.0.1');
