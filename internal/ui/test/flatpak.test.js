// What the page says of what differs in the Flatpak.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticeKey, rememberNote, updateNotice } from '../src/core/flatpak.js';

test("an installed Dens's notice gives the update command, and no update gives none", () => {
    assert.equal(updateNotice({}), null);
    assert.deepEqual(updateNotice({ updateVersion: 'v1.2.0', updateCommand: 'sudo dens update' }),
        { text: 'Dens v1.2.0 is available. To update, run:', command: 'sudo dens update', notes: 'https://dens.chat/changelog/#v1.2.0' });
});

test("the Android app's notice installs an update it downloaded and checked", () => {
    assert.deepEqual(updateNotice({ updateReady: 'v1.5.1' }),
        { text: 'Dens v1.5.1 is ready to install.', action: 'install', label: 'Install', notes: 'https://dens.chat/changelog/#v1.5.1' });
});

test("the Flatpak's notice restarts into an installed update, updates where Flatpak lets Dens, and sends to the software center otherwise", () => {
    assert.equal(updateNotice({ flatpakUpdate: { available: false, installed: true } }).action, 'restart');
    // The version, where Dens asked the newest build installed.
    assert.equal(updateNotice({ flatpakUpdate: { installed: true, version: 'v1.2.1' } }).text, 'Dens v1.2.1 is installed.');
    assert.equal(updateNotice({ flatpakUpdate: { installed: true } }).text, 'An update to Dens is installed.');
    assert.equal(updateNotice({ flatpakUpdate: { available: true, installed: true, can_install: true } }).action, 'restart');
    assert.equal(updateNotice({ flatpakUpdate: { available: true, can_install: true } }).action, 'update');
    const gnome = updateNotice({ flatpakUpdate: { available: true, can_install: false } });
    assert.equal(gnome.action, undefined);
    assert.match(gnome.text, /software center\.$/);
    const permission = updateNotice({ flatpakUpdate: { available: true, refused: 'Self update not supported, new version requires new permissions' } });
    assert.match(permission.text, /new permission\.$/);
});

test("each notice links the notes of the version it names on the site, or every release's where it names none", () => {
    const notes = (status) => updateNotice(status).notes;
    assert.equal(notes({ updateVersion: 'v1.21.0', updateCommand: 'sudo dens update' }), 'https://dens.chat/changelog/#v1.21.0');
    assert.equal(notes({ updateReady: 'v1.21.0' }), 'https://dens.chat/changelog/#v1.21.0');
    assert.equal(notes({ flatpakUpdate: { installed: true, version: 'v1.21.0' } }), 'https://dens.chat/changelog/#v1.21.0');
    assert.equal(notes({ flatpakUpdate: { installed: true } }), 'https://dens.chat/changelog/');
    assert.equal(notes({ flatpakUpdate: { available: true, can_install: true } }), 'https://dens.chat/changelog/');
    assert.equal(notes({ flatpakUpdate: { available: true } }), 'https://dens.chat/changelog/');
    // A prerelease, as a manual test's, has no notes of its own there.
    assert.equal(notes({ updateVersion: 'v1.21.0-m28.1', updateCommand: 'sudo dens update' }), 'https://dens.chat/changelog/');
    assert.equal(notes({ updateReady: 'v1.21.0#x' }), 'https://dens.chat/changelog/');
});

// The key a dismissal is kept under is a released format: what v1.19.0
// kept for each notice still names it.
test('a notice keeps the key v1.19.0 dismissed it by', () => {
    const v119 = [
        [{ version: 'v1.19.0', updateVersion: 'v1.20.0', updateCommand: 'sudo dens update' }, 'v1.19.0|Dens v1.20.0 is available. To update, run:'],
        [{ version: 'v1.19.0', updateReady: 'v1.20.0' }, 'v1.19.0|Dens v1.20.0 is ready to install.'],
        [{ version: 'v1.19.0', flatpakUpdate: { installed: true, version: 'v1.20.0' } }, 'v1.19.0|Dens v1.20.0 is installed.'],
        [{ version: 'v1.19.0', flatpakUpdate: { installed: true } }, 'v1.19.0|An update to Dens is installed.'],
        [{ version: 'v1.19.0', flatpakUpdate: { available: true, can_install: true } }, 'v1.19.0|An update to Dens is available.'],
        [{ version: 'v1.19.0', flatpakUpdate: { available: true } }, 'v1.19.0|An update to Dens is available. Update it in your software center.'],
    ];
    for (const [status, key] of v119) assert.equal(noticeKey(status, updateNotice(status)), key);
});

test('Remember says where the key is kept, and why in a file', () => {
    assert.match(rememberNote({ on: false }).text, /each time it starts/);
    assert.match(rememberNote({ on: true, where: 'keyring' }).text, /keyring keeps it/);
    const file = rememberNote({ on: true, where: 'file', problem: 'Your desktop has no keyring Dens can reach.' });
    assert.match(file.text, /file/);
    assert.equal(file.problem, 'Your desktop has no keyring Dens can reach.');
    assert.match(rememberNote({ on: false, asking: true }).text, /Asking your keyring/);
});
