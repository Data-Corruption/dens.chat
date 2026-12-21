// A YouTube video's ID, as the page checks one before it reaches YouTube:
// in a player's address (youtube.jsx) and in a command to the room's
// player (voice/room.js). Pure, so the room's rules can hold it.

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

// videoID says whether s is a YouTube video's ID, as the den checks one.
export function videoID(s) {
    return typeof s === 'string' && VIDEO_ID.test(s);
}
