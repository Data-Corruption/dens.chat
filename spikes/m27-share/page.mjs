// Reads and works the spike's hook in the app's WebView over DevTools,
// through the e2e's drive.mjs, which sits beside it in the container.
//
// Usage: ANDROID_APP=chat.dens.Dens.spike node page.mjs SERIAL COMMAND
//   state        the page's address and the hook's last log lines
//   log [N]      the hook's last N log lines
//   js EXPR      an expression's value, with no user gesture
//   jsg EXPR     the same with one, as a tap gives
import { webview } from './drive.mjs';

const [serial, command, arg] = process.argv.slice(2);
const b = await webview(serial);
try {
    const run = (expr, gesture) => b.eval(expr, gesture);
    switch (command) {
        case 'state':
            console.log(JSON.stringify(await run('({ href: location.href, log: window.__st ? window.__st.log.slice(-8) : null })', false), null, 1));
            break;
        case 'log':
            for (const l of await run(`window.__st.log.slice(-${Number(arg || 20)})`, false)) console.log(JSON.stringify(l));
            break;
        case 'js':
            console.log(JSON.stringify(await run(arg, false)));
            break;
        case 'jsg':
            console.log(JSON.stringify(await run(arg, true)));
            break;
        default:
            console.error(`no command ${command}`);
            process.exitCode = 2;
    }
} finally {
    b.close();
}
