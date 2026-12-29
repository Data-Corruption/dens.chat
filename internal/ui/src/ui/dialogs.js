// Opening what the app holds from anywhere on the page: a den's Manage
// dialog, as from its menu and the alerts that point at what's in it; the
// settings, which hold a den's sections of the member's own; the ways out
// of a den, as from its tile's menu and those sections; the quick
// switcher and the list of keys; Add a den and Add a device, as from
// the rail; the picker that links a member's accounts, as from a profile
// card or a DM's menu; every release's notes, as from the settings; and a
// den's new DM recovery key, on the screen only Done closes. The app shows
// the dialogs; this keeps their openers out of the modules the dialogs
// themselves use.

const openers = new Set();
const settingsOpeners = new Set();

// openSettings opens the settings at a section, "appearance", "chat",
// "notifications", "voice", "relay" or "system", from anywhere on the
// page; with none, at the first, or on the phone layout at the list of
// them. With denID, they hold that den's sections of the member's own
// too, "devices", "password", "code", "files", "blocked" and "leave", as they do on
// its page.
export function openSettings(section = '', denID = '') {
    settingsOpeners.forEach((fn) => fn({ section, denID }));
}

export function onOpenSettings(fn) {
    settingsOpeners.add(fn);
    return () => settingsOpeners.delete(fn);
}

// openManage opens a den's Manage dialog at a section, or at its first.
export function openManage(denID, section = '') {
    openers.forEach((fn) => fn({ denID, section }));
}

export function onOpenManage(fn) {
    openers.add(fn);
    return () => openers.delete(fn);
}

const switcherOpeners = new Set();
const shortcutOpeners = new Set();

// openSwitcher opens the quick switcher, as Ctrl+K does.
export function openSwitcher() {
    switcherOpeners.forEach((fn) => fn());
}

export function onOpenSwitcher(fn) {
    switcherOpeners.add(fn);
    return () => switcherOpeners.delete(fn);
}

// openShortcuts opens Keyboard shortcuts, as Ctrl+/ does.
export function openShortcuts() {
    shortcutOpeners.forEach((fn) => fn());
}

export function onOpenShortcuts(fn) {
    shortcutOpeners.add(fn);
    return () => shortcutOpeners.delete(fn);
}

const addDenOpeners = new Set();
const addDeviceOpeners = new Set();

// openAddDen opens Add a den from anywhere on the page: with nothing, at
// its start; with { way }, at one of its ways in; with
// { den, username, name }, to sign in to a den again, and
// denID for one another device left to sign in to; with { pending }, at a
// sign-in that waits on this device.
export function openAddDen(start = {}) {
    addDenOpeners.forEach((fn) => fn(start));
}

export function onOpenAddDen(fn) {
    addDenOpeners.add(fn);
    return () => addDenOpeners.delete(fn);
}

// openAddDevice opens Add a device for a den, by its ID, or with none for
// whichever den can take one.
export function openAddDevice(denID = '') {
    addDeviceOpeners.forEach((fn) => fn(denID));
}

export function onOpenAddDevice(fn) {
    addDeviceOpeners.add(fn);
    return () => addDeviceOpeners.delete(fn);
}

const exitOpeners = new Set();

// openExit opens a den's way out for this member: "signout", for this
// device alone, or "leave", or what stands in its place where the den
// can't be reached.
export function openExit(denID, way) {
    exitOpeners.forEach((fn) => fn({ denID, way }));
}

export function onOpenExit(fn) {
    exitOpeners.add(fn);
    return () => exitOpeners.delete(fn);
}

const linkOpeners = new Set();

// openLinkPicker opens Link with another account for an account, as
// { den_id, member_id }.
export function openLinkPicker(account) {
    linkOpeners.forEach((fn) => fn(account));
}

export function onOpenLinkPicker(fn) {
    linkOpeners.add(fn);
    return () => linkOpeners.delete(fn);
}

const keyShowers = new Set();

// showNewKey shows a den's new DM recovery key once, on the screen the app
// holds for what a den gives once, as a join's codes: den is the den's
// status, seal the key. A dialog would lose it to a tap outside, Escape
// or Back.
export function showNewKey(den, seal) {
    keyShowers.forEach((fn) => fn({ den, seal }));
}

export function onShowNewKey(fn) {
    keyShowers.add(fn);
    return () => keyShowers.delete(fn);
}

const whatsNewOpeners = new Set();

// openWhatsNew opens every release's notes.
export function openWhatsNew() {
    whatsNewOpeners.forEach((fn) => fn());
}

export function onOpenWhatsNew(fn) {
    whatsNewOpeners.add(fn);
    return () => whatsNewOpeners.delete(fn);
}
