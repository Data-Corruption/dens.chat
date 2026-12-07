// A channel's message list and composer, and a conversation's: one
// person's DMs in several dens, or every den's notes, as one list, each
// den's thread paged by the run of conversation.js.
//
// The list holds one contiguous run of at most WINDOW messages, never the
// whole channel, and none that lie more than SCREENS screens beyond what's
// shown, so a run of photos holds far fewer than a run of text. Scrolling
// near either end loads the next page and cuts the far end, so memory
// stays flat however far back a member scrolls (see paging.js). While the
// run holds the newest message the list is attached to the live tail and
// new messages append, unless the member is reading far enough up that the
// run is full; jumping to an old message (a reply's quote) loads the page
// around it and detaches, and new messages then only update a "jump to
// present" bar.
//
// A DM's or a note's message comes with shown, a token of which message
// it is and at which revision, as the service gave it to the page. An
// edit, a tick, a forward and a reply send it back, and the service acts
// only where the den still lists that message under the ID: the ID alone
// is the den's word. A channel's message has none.
//
// The pane is in parts: channelpane.jsx and conversationpane.jsx, each
// with its own way through, and pane.jsx, what the two are both made of;
// messagerow.jsx, a message in the list; composer.jsx, the box; and
// messagelist.js and messageparts.jsx, what those share. What the rest of
// the page and its tests take of them, they take from here.

import { ChannelPane } from './channelpane.jsx';
import { ConversationPane } from './conversationpane.jsx';

export { Composer, boxHeight, spoilable, typingLine } from './composer.jsx';
export { continues, dividerAt, editable, openAt, readTarget, viewed } from './messagelist.js';
export { MessageRow } from './messagerow.jsx';

// MessagePane shows a text channel, or with threads a conversation: a DM
// or the member's notes, one den's thread or several (see
// ConversationPane). Each keeps its own props, and its own way through.
export function MessagePane(props) {
    return props.threads ? <ConversationPane {...props} /> : <ChannelPane {...props} />;
}
