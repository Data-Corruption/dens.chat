// An update's notice, and what installs it: a command for an installed
// Dens; for the Flatpak, a button where Dens may install it or restart
// into it, or the software center; and in the Android app, a button that
// has Android's installer ask the member to confirm it. Each links the
// coming version's notes on the site. The notices strip
// shows it as a line the member may dismiss, which this browser keeps
// until the next update; the settings' System and the page with no den
// show it whatever was dismissed, so its command is never out of reach.

import { useState } from 'preact/hooks';
import { api } from './core/api.js';
import { Actions, Button, ErrorText, Notice, buttonClass, useAction } from './ui/components.jsx';
import { StripLine } from './ui/strip.jsx';
import { noticeKey, restartDens, updateNotice } from './core/flatpak.js';

const DISMISSED = 'DENS_UPDATE_DISMISSED';

function dismissedKey() {
    try {
        return localStorage.getItem(DISMISSED) || '';
    } catch {
        // Storage can be unavailable (private windows): it shows again.
        return '';
    }
}

/** UpdateNotice is the notice of an update status names, if any; with
    dismissible it's the strip's line, which the member may dismiss until
    the next one */
export function UpdateNotice({ status, dismissible = false }) {
    const notice = status ? updateNotice(status) : null;
    const key = notice ? noticeKey(status, notice) : '';
    const [dismissed, setDismissed] = useState(dismissedKey);
    const act = useAction();
    if (!notice || (dismissible && dismissed === key)) return null;
    const go = () => act.run(async () => {
        if (notice.action === 'install') await api.post('/api/update');
        else await restartDens(notice.action === 'update' ? '/api/update' : '/api/restart');
    });
    const dismiss = () => {
        try {
            localStorage.setItem(DISMISSED, key);
        } catch {
            // As above: it stays dismissed until the page reloads.
        }
        setDismissed(key);
    };
    const words = (
        <>
            {notice.text}
            {notice.command && <> <code class="rounded bg-base-300 px-1">{notice.command}</code></>}
        </>
    );
    const install = notice.action && (
        <Button busy={act.busy} onClick={go}>
            {act.busy ? (notice.action === 'install' ? 'Opening the installer…' : 'Restarting…') : notice.label}
        </Button>
    );
    const notes = (
        <a class={buttonClass('quiet')} href={notice.notes} target="_blank" rel="noopener noreferrer" data-update-notes>What's new</a>
    );
    if (dismissible) {
        return (
            <StripLine data-strip-update data-update-notice actions={<>{install}{notes}<Button kind="quiet" onClick={dismiss}>Dismiss</Button></>}>
                {words}
                {act.error && <span class="text-error"> {act.error}</span>}
            </StripLine>
        );
    }
    return (
        <Notice kind="info" data-update-notice>
            <span>{words}</span>
            <Actions>{install}{notes}</Actions>
            <ErrorText message={act.error} />
        </Notice>
    );
}
