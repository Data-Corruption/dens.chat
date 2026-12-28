// What proves the member is the one at this device, where the page asks:
// the local password's box, or, on a phone with none set, its screen lock,
// which Android asks for over the page once the act is pressed. The
// service decides which, and asks the phone; the page only waits.

import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

/** ScreenLock says whether the phone's screen lock stands in for the local
    password, as on, with refresh, which asks the service for its status
    again once a password is set. */
export const ScreenLock = createContext({ on: false, refresh: async () => {} });

/** Proof is children, the local password's box, or a line saying the phone
    asks for its screen lock. */
export function Proof({ children }) {
    if (!useContext(ScreenLock).on) return children;
    return <p class="text-sm text-base-content/70" data-screen-lock>Your phone will ask for your fingerprint, face or PIN.</p>;
}
