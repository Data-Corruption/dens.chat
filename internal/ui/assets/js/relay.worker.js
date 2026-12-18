// Holds the socket of a page's listening to another of the member's
// devices' sound, or of a share's sound from one app, off the page's
// thread: the service sends the packets several to a message, each under
// its length, 4 bytes little-endian, and the worker hands each to the
// player's worklet, on the port the page gives it. As the socket's sound
// ends the service says why, which the worker tells the page, as it does
// the socket closing; the service's other words reach the page as they
// came, and the page's go out on the socket once it's open.
//
// The page posts {port}, then {url} to start, {port} again as the player
// moves to another context, {send} with text for the service, and {stop}
// to close the socket.

// split cuts a message into its packets.
export function split(buf) {
    const view = new DataView(buf);
    const out = [];
    for (let at = 0; at + 4 <= buf.byteLength; ) {
        const n = view.getUint32(at, true);
        if (at + 4 + n > buf.byteLength) break;
        out.push(buf.slice(at + 4, at + 4 + n));
        at += 4 + n;
    }
    return out;
}

// handler is what the worker does with what the page posts, given how to
// open a socket and to post to the page: apart from the worker's scope so
// the tests can run it.
export function handler(open, post) {
    let socket = null;
    let port = null;
    // What the page said before the socket opened, in order.
    let waiting = [];
    return (m = {}) => {
        if (m.port) port = m.port;
        if (m.url) {
            socket = open(m.url);
            socket.binaryType = 'arraybuffer';
            socket.onopen = () => {
                for (const text of waiting) socket.send(text);
                waiting = [];
            };
            socket.onmessage = (msg) => {
                if (typeof msg.data === 'string') {
                    let said = null;
                    try {
                        said = JSON.parse(msg.data);
                    } catch {
                        return;
                    }
                    if (said?.t === 'ended') post({ t: 'ended', why: said.why || '' });
                    else post({ t: 'text', text: msg.data });
                    return;
                }
                for (const pkt of split(msg.data)) port?.postMessage(pkt, [pkt]);
            };
            socket.onclose = () => post({ t: 'closed' });
        } else if (m.stop && socket) {
            socket.onclose = null;
            socket.close();
        }
        if (typeof m.send === 'string') {
            if (socket && socket.readyState === 1) socket.send(m.send);
            else waiting.push(m.send);
        }
    };
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
    const handle = handler((url) => new WebSocket(url), (m) => postMessage(m));
    globalThis.onmessage = (e) => handle(e.data || {});
}
