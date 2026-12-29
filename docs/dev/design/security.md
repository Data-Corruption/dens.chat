# Security hardening

Part of [Dens's design](../design.md): the checklist every change is held to, by area.

The localhost page is the most valuable target: an XSS there reaches every joined den, the vault and the local API. Any den member can send you content, so all of it is hostile input.

Before the first release an audit checked every item here against the code (2026-10-11), with a probe where a claim needed one, such as the Windows control pipe closed early, run natively, and the addresses in Chrome's answers, from headless Chrome on Windows; it also measured the markdown parser on hostile text and the snapshot's scan at a million messages. What it found was fixed for v1.0.0. An item a later milestone adds is checked as it's built.

## Processes and listeners

### Client page and listener

- [x] CSP: `default-src 'none'`, with scripts, styles, images, media, fonts, connections and forms limited to `'self'`, images also from `data:`, media on the page also from `blob:` (for Steam trailers via `URL.createObjectURL(MediaSource)`, while the den listener keeps `media-src 'self'`), scripts also compiling WebAssembly (below), no inline scripts, frames only from YouTube's player, `frame-ancestors 'none'` and `base-uri 'none'`.
- [x] Messages rendered by an escaping markdown subset; names and channel descriptions treated as untrusted text.
- [x] Filenames treated as untrusted text, and files shown inline only as the image type the local service found them to be, sandboxed and never cached by the browser.
- [x] Exact `Host` check (`127.0.0.1:<port>`, `[::1]:<port>` or `localhost:<port>`) against DNS rebinding.
- [x] `Origin` check on every write, and on a WebSocket upgrade wherever one is sent, as every browser sends it: a client that sends none isn't a browser, and could write the header itself.
- [x] Session cookie `HttpOnly`, `SameSite=Strict`; pairing tokens single use and short-lived.
- [x] Listener bound on both `127.0.0.1` and `::1`.
- [x] Everything from a den is hostile input: the client service checks every den response against the protocol's types and limits before storing or forwarding it.
- [x] A den's error codes reach the page only when they're codes the page knows, and a client follows a den to a new address at most once a minute, one check at a time, never to plain `http` or loopback for a den elsewhere, and follows no redirect.
- [x] The page parses a message in time proportional to its length, and once per text.
- [x] The CSP allows WebAssembly for RNNoise (`'wasm-unsafe-eval'`), but not `eval`.
- [x] Rewritten links stay on their own site: hosts match exactly, as a URL parser reads them, so a lookalike is never rewritten into a real link.
- [x] A link to a message names what this member's Dens knows of where it points, never what its sender wrote, and opens in Dens, never in the browser, unless the member asks the browser to.
- [x] A message's link to the page's own address is drawn as text: no den's link goes there, and a tap on one in the Android app would move the page itself, to an address whose fragment it reads as a pairing link's, a notification's or a share's.
- [x] The page's links to the public guides open in a new tab, with no opener and no referrer (v1).
- [x] The page frames nothing but YouTube's player from `https://www.youtube-nocookie.com` (`frame-src`), only for a member with players on who clicked a cover or opened a call's room, sandboxed without top navigation, at an address the page built from an ID it checked; its popups can't reach the page. A message's player is sent nothing and unheard. The room's is sent the page's handshake and commands alone: a play, a pause, a time, and the room's next video by an ID the page checked the same way. The page takes messages from the room's player alone, while the room is open, where a message's origin is `https://www.youtube-nocookie.com` and its source that frame's window, and reads from one a time, a length, a state and an error, as numbers within bounds, whether the video is live, whether it has an error, the video's ID, compared with the room's alone, and that the browser kept it from starting with its sound; nothing a frame sends is drawn or kept but the length, by which an end is judged, nor sent as an act but a play, a pause or a time, where the frame holds the focus the member's click or tap there gave it, which the page takes back once the act has gone or 5 seconds on, and the member may change the room, a live video's play alone. What it lets in: YouTube, or whoever breaks its player, can end the room's video early for the call, put that member's player out of step, or, in the seconds after the member's click in the player, or while it's fullscreen, pause or seek the room, as the member could. One frame plays a queue through, so a player broken at one video is still there for the videos after it, where each video had a new frame's.
- [x] The local service fetches nothing from YouTube but the oEmbed and picture addresses it builds from a checked video ID, follows no redirects, caps what it reads, cleans titles as names, and serves a picture only as a JPEG it read and stripped, with a member's file's headers.
- [x] The local service fetches nothing from Steam but the store's, price, players' and tags' addresses it builds from a checked app ID, pictures from Steam's fixed assets host at a path checked against that ID, and primary trailers (all-ages first, falling back to a mature highlight only on an adult-only app behind its cover) from `video.akamai.steamstatic.com/store_trailers/` only on play click at paths checked against that ID; it follows no redirects, caps what it reads (64 KiB manifest, 4 MiB chunk), rejects XML directives and `BaseURL`, cleans text as names, serves pictures only as stripped JPEGs and trailer segments only after sniffing ISO-BMFF (`ftyp` init, `styp`/`moof` chunk) with `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`; and an app for adults only keeps its pictures and trailer covered and unasked until the member asks.

### Den listener

- [x] Serves only den routes; no client or admin routes compiled into its router.
- [x] Challenge answers sign the den's address, and clients send nothing to an address the den didn't sign, so no relay can pass a sign-in through.
- [x] A password alone doesn't add a device: another of the member's devices approves it, or a recovery code stands in. With no password, a device adds one only by vouching for it with its own key's proof, which its install does only behind its local password or the phone's screen lock (see [Signing in once](#signing-in-once)).
- [x] A scanned sign-in code reads as a den's address and a username, or as 16 digits, by one grammar in the service and the page, tested against one file of cases, or as nothing; what reads only fills the fields a member would type, and the page's reader refuses codes past version 10 and segments Dens makes none of.
- [x] A DM's key is sealed to its two members' identities and signed by its maker's, which the den checks before it takes the key and can't open; the den starts none of the exchanges older Dens made keys by, and the DM seal never reaches the den.
- [x] Request size limits, WebSocket message size limits, and rate limits per IP and per member, with one budget for a member's messages across every channel and DM. A request's body arrives within a minute.
- [x] Invite codes: 128-bit random, single use unless staff allow more (at most 100), expiring, stored hashed.
- [x] Bearer tokens only, never cookies, so no web page can make a browser act on a den.
- [x] The den's ring of recent events is held to 64 MiB as well as its count and age.
- [x] Staff powers stop at DMs, and a ban is lifted only by staff of the rank of whoever placed it, or higher.
- [x] Only the desktop user of the den's machine, with the local password, makes an owner invite, which is used once within an hour.

### Control endpoint

- [x] Every connection authorized by OS-reported peer identity against the recorded desktop user.
- [x] The CLI verifies the server's identity before trusting a response.
- [x] Windows pipe: `FILE_FLAG_FIRST_PIPE_INSTANCE`, `PIPE_REJECT_REMOTE_CLIENTS`, one listening instance at all times, DACL granting SYSTEM and the service SID full access and the recorded user only `0x12019b` (never `GENERIC_WRITE`).
- [x] The endpoint keeps answering after a client that opens it and closes at once, and on Windows a service that fails after starting is restarted, as systemd restarts it on Linux.

### Service sandbox (Linux)

- [x] `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp`, `PrivateDevices`, `RemoveIPC`.
- [x] `ProtectKernelTunables`, `ProtectKernelModules`, `ProtectKernelLogs`, `ProtectControlGroups`, `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `ProcSubset=pid`.
- [x] `RestrictNamespaces`, `RestrictRealtime`, `RestrictSUIDSGID`, `LockPersonality`, `MemoryDenyWriteExecute`.
- [x] Empty `CapabilityBoundingSet` and `AmbientCapabilities`, `SystemCallArchitectures=native`, `SystemCallFilter=@system-service`, `SystemCallErrorNumber=EPERM` so a blocked call fails and is logged instead of killing the service.
- [x] `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK`. Netlink is needed for interface enumeration, which Pion's ICE gathering uses; without it `net.Interfaces` fails.
- [x] `LimitCORE=0`, `UMask=0077`, `StateDirectory=dens/%i/data` (mode 0700) and `RuntimeDirectory=dens/%i` (mode 0755, for the socket) as the only writable paths.
- [x] `systemd-analyze security` rates the unit 1.5 ("OK") on every supported distro; the lifecycle e2e fails above that.

### Service sandbox (Windows)

- [x] Virtual account, `SERVICE_SID_TYPE_RESTRICTED`, required privileges limited to `SeChangeNotifyPrivilege`.
- [x] Protected DACL on the state directory and data key blob: SYSTEM, Administrators and the service SID only.
- [x] `dens.exe` excluded from Windows Error Reporting.

### Hosting and the Flatpak

- [x] Nothing of the den listens until the owner turns hosting on, with the local password, and turning it off closes the den listener and the media ports at once.
- [x] The Windows firewall rules admit only `dens.exe`, on the media ports alone.
- [x] The Flatpak keeps no copy of its key that opens without the local password unless the member asks it to remember, and never keeps the password itself. It takes the Secret portal's secret only once it has answered the same twice, and never replaces a remembered copy that doesn't open.
- [x] The Flatpak refuses data a newer version wrote.
- [x] The Flatpak's repository is GPG-signed and built only from release binaries whose cosign signatures CI has checked, and its key reaches only the job that publishes it, from `main`.

### The Android app's updates

- [x] The updater downloads an APK only once the release's checksums check out, against the release workflow's identity and Sigstore's trusted root, as cosign would check them, and offers it only matching them, newer than itself; a build without the identity updates from nothing.
- [x] Android's installer installs it only once the member confirms, and only signed with the release's key; the app asks for `REQUEST_INSTALL_PACKAGES` alone.
- [x] The APK's key reaches only the release job, from `main`, and a release's build refuses an APK that key alone didn't sign. The release pipeline checks each release's signature as the app will before publishing it.

### A share from another app

- [x] A share to the Android app sends nothing: its text lands in the message box of the place the member picks, as a message's text, and waits there for Send. Its files go up to that place's den as the member picks it, as any file added to a draft does, and wait there too.
- [x] The shell keeps of a share its text, 20,000 characters at most, and ten files at most, each a `content:` Uri of another app's provider that opens; a share of more files keeps none, and longer text is left out whole. A `file:` Uri, one of the app's own, and one of MediaStore's that the app reads with no grant of the sender's, which is a file it saved there itself, as a photo saved from Dens, are refused, so no app names a file of Dens's for the member to send. A file the member gave Dens earlier, by a share or the paperclip, stays granted while the activity lives, and a sender that names it puts it before them again.
- [x] The shell gives a share's files once, to a chooser that asks by the ID it made for that share, 128 random bits its own load of the page carried: a page told of a share by an address the shell didn't write, as a link would, can't name it and gets none, and every other chooser opens Android's picker. The files go as they're given, with a newer share and with the activity, and an activity made again tells its page only of a share no page was told of.
- [x] The page reads a share's fragment in the app alone, takes it out of its address at once, and holds text past 20,000 characters to be none; the fragment carries a count, the ID and the text, never a file's name or address.
- [x] The shell logs a share's counts, never its text, a Uri or a file's name.

### Logs and data

- [x] No message content, tokens, keys or IPs in logs; log IDs and event types only. That holds for the addresses Go's network errors name too, of dens and of the release host. Pion's own messages, which name addresses, reach the log only in development instances.
- [x] A page's notes on its call reach the log by their own fields alone, words from fixed lists and numbers bounded, at most two a second after a burst of 64; the logs' download is a paired browser's alone.
- [x] SQLite `secure_delete=ON`.
- [x] Signed releases: the installers and `dens update` verify cosign signatures against the release workflow's identity.
- [x] No release older than the installed one installs, and only command-line flags, never the environment, change where releases come from or skip their verification, which a binary the release pipeline built refuses.
- [x] Nothing a crash leaves in the data directory's `tmp` outlives the next start, and a backup holds every file its snapshot names.
- [x] The binary carries the license notices of everything it includes, and CI fails when they're stale.

## The page

### Custom themes

- [x] A theme reaches the page's styles as DaisyUI's variables alone, each a color as `#rrggbb` or `oklch(L% C H)` or a number in its unit and range, written out by the page itself, whether the member made it, the browser kept it or a code held it.
- [x] A theme's block is read value by value, each it knows parsed and written out again, the rest left out; a v1.13.0 code is read whole, by one pattern of hex digits; and its name shows as text.
- [x] The chat's background stays on the member's install: the client router alone serves and takes it, its writes behind the `Origin` check, and it's served as the image it is, sandboxed and never cached.
- [x] The service takes only a still PNG, JPEG or WebP, by its own look at the bytes, of at most 10 MB, strips it, and keeps it sealed with the data key.
- [x] Nothing about the background is logged but that it was set or removed.

### Drafts

- [x] What a member is writing is kept in the page's memory alone, by den and channel: the page writes it to no storage of the browser's, its history or an address, and the service never hears its text, so a reload or a restart empties it. A browser's own session restore may keep what a box holds, which the page leaves on: turning it off would take a phone keyboard's suggestions.
- [x] A page that outlives its Dens being locked or its pairing keeps no draft, once it hears, which it does as its stream finds the service again and within a minute; and a den left or taken off this device from this page, or saying the member is out, takes its drafts; a den's word reaches only its own places' drafts, and a draft goes on a definite word, never on what a list lacks.
- [x] A draft's files are its den's and channel's from the moment they're added, uploaded there alone as they're added, a DM's sealed for it, and wait at the den, the service keeping a photo's or video's two versions beside, until they're sent, taken off or an hour old; a box moved to another den takes its text and poll and leaves the reply, files and editors. Their uploads, a switch of a photo's version and each free of what a file took take turns, two to a den and four in all, so a den slow to take its own holds no other den's requests; a video's preview, which the den says an upload wants, is made in its upload's turn and given a minute to be taken, and whatever has a turn stops as its file or its den goes, or Dens locks. One that neared the den's hour goes up again as the member comes back or sends, which tells the den that much and names no channel.

### What's new

- [x] What's new shows the changelog the binary carries and a banner among the page's own assets: nothing of it comes from the site or the release host, so whoever holds either puts no word or picture in a member's Dens. A release's notes are drawn as text, their bold and code as elements. An update's notice links the site's changelog, which opens outside the page.

### Getting around

- [x] The switcher draws every den's names, its channels' and members', as text, from that den's state on this install, which holds only what the member sees; opening it asks no den anything. An entry that names a den gives the den's address's host beside its name, in an element of its own.
- [x] A channel's link names its den by ID and the channel by ID; its chip's words are the member's own Dens's, and a click opens only a text channel, DM or notes the member sees, never a call, one out of sight reading `#unknown`, as one gone does.
- [x] `POST /api/read` moves the member's position only where they see the channel, by the snapshot's own rule, never backward, in one write that counts toward their writes, and tells their sessions alone.
- [x] A voice key bound over a page key takes its press, so the page acts on no key the member gave a voice action.

### The rail and the DMs place

- [x] A den chooses its name and its icon, and one can copy another's, so a tile's label, its tip and its menu's head, and with more than one den joined a DM's row's label, the title of each of its dens' names and its menu's head, and the notes' row's label and titles, give the den's address's host beside the name, in a menu's head as an element of its own, so a name can't write one; the tile's letters, the tip and the menus draw what a den names as text, each line clipped to its own box.
- [x] The den takes as its icon only a still PNG, JPEG or WebP, square, 64 to 512 pixels a side and at most 2 MiB, its owner's own upload, unsealed and waiting to be used, and only from its owner.
- [x] A client takes a den's icon only by an ID as a den writes them, from a den that says it keeps one, and names it to the page only once it holds a copy it checked as the den checked the upload; it serves only bytes that check, read and checked again, and never the icon's preview.
- [x] The page puts an icon's ID into an address only where it's digits alone, draws the icon with an `<img>` alone, and shows the tile's letters where it doesn't load.
- [x] The icon's file opens to members alone, a join's preview naming none; its line in the audit log has no value, and nothing about it is logged but IDs.
- [x] The last place the browser keeps is `/` or a den's address and is read as nothing else: anything else kept means the DMs place, and a den that left the list, signed this device out or removed its member isn't opened. The last conversation it keeps is a DM's, the notes' or a den's collections' address, read as nothing else, and opened only by the member's click on the DMs slot, in a den the list holds that neither signed this device out nor removed its member, while that den's state, as this install last had it, says it's there.
- [x] The DMs list draws each row from its own den's state on this install, in that den's context; the time a den gives for a channel's last message orders the member's DMs and does nothing else.

### One conversation

- [x] Who is one person is the member's word, the service's `people` alone, which the page reads in one place and no den is told of or asked about. One person's DMs merge only where a DM exists in each den, and the page keeps nothing of it, so a conversation comes apart as `people` drops an account, its pane never made again.
- [x] The den a message goes through is named over the message box, its name and its address's host each an element of its own. The box starts at a thread whose draft holds something, the address's first, and otherwise at the den the newest message came through, by each den's own time, one further than five minutes ahead of this device's clock saying nothing; follows the den of an arriving message, and starts again as a den joins, at a thread's draft where one holds something, only while it holds nothing and the member picked none; and otherwise moves by the member's click alone, never under text, files, a reply or other editors, nor for a den that goes offline, holds or closes. One whose den leaves the conversation while it holds something, or comes back on another channel, names that den still and sends nothing until the member picks.
- [x] A row is named by its den and its ID together, since a den gives its own IDs and can give another's: a reply, an edit, a tick, a reaction, a delete, a forward, a save, a file and a jump go to their message's den and channel, a reply's quote is looked up among its own den's rows, and no den is sent another's ID, its read position among them, which it is sent only for a row that showed. A reply and files go nowhere but the den they were made for.
- [x] A line names the den above its rows wherever it changes, with its address's host, and each row is drawn in its own den's context, its members, emoji and links. A den's name is a text child wherever it shows, and on screen never one string with its host, which is drawn whole where the name may be cut; an accessible label that names a den gives its host after its name.
- [x] No verified check crosses a link: a conversation's row and header show the mark only where the member verified the account at every den of it, and each den's own check, named for its den, shows in the profile's place, the box's menu and that den's profile card. A line where keys changed sits where its den's time for it falls, under that den's own line, with its host, wherever the rows beside it are another den's.
- [x] Forward lists a person once and names the den the forward goes through, with its address's host, since it has no box to say it.
- [x] What a den can do alone, which the guide says. The order across dens is each den's clock's, so a den whose clock runs ahead shows its rows after the other's, and one within five minutes of this device's clock can be where the box starts and the row opens. A den that answers every older page with more rows of its own, dated after the other den's, keeps the other's out of the run from its newest on, since nothing tells it from a den with that much history: those rows are never told read to their den, every read going through one gate that holds back an ID at or past a row the run holds that hasn't shown, so their thread stays unread, until the window lets go of them above where the member reads, as a channel's does of its oldest, or the member sends a message through that den, which reads its thread there up to it and takes its rows off the bar; the bar counts them, as the conversation opens and as one arrives, and goes to them by a jump, whose message is pinned while the member is at it, through whatever a den answers or sends meanwhile; a message this pane sent is drawn, gone to, or said not to show, and beside another den's thread nothing else is the member's own: only a nonce the pane sent, once, from the den and channel it went to and until its post is answered, so a den that names the member as author, sends a nonce again or keeps one back moves nothing; and the conversation parts only as the member separates that den's account, leaves the den or removes it from this device, or as the den signs this device out or shows that account as gone from it. Nothing proves two accounts are one person: a link names an account by its den's member ID, so a den that gives a linked account new keys puts whoever holds them in the conversation, its rows under that den's own line and the conversation's mark gone, and gets only what the member sends through that den; where the member verified the account there, the box sends nothing through that den until they compare again or send anyway.

## Members

### Custom roles

- [x] Custom roles gate channel visibility only (no moderation powers), capped at 50 per den; names are 1 to 32 cleaned characters, unique case-insensitively, treated as untrusted text by clients and the page.
- [x] Contradictory channel states (`staff_only` with non-empty `role_ids`) and `role_ids` on DMs or notes are rejected by both the den and clients; clients reject snapshots naming unknown role IDs.
- [x] Deleting a role fails closed inside one transaction: any channel or orphaned ended event whose only role was deleted flips to `staff_only = 1` rather than opening to everyone, and affected callers disconnect at once.
- [x] Non-staff never learn hidden role names or memberships: snapshots, profiles and live role events expose only roles referenced by channels the viewer can see, and channel/member role changes invalidate resume points for affected non-staff.
- [x] Channel visibility is enforced uniformly across history, writes, reactions, polls, files, change sync, Mark all as read, `@everyone`, co-editors, typing/focus, voice joins/moves and voice-channel events.

### Name styles

- [x] A name's style reaches the page's styles as a font family from the page's own list and colors of six hex digits alone, checked by the den as it's set, by the client as a den sends it, and by the page as it draws it.
- [x] The fonts are the binary's own, fetched from the page's origin under `font-src 'self'`, and each license is in the notices.
- [x] A color that wouldn't read on the reader's theme is moved until it does, so a name can't hide in its background, and a reader turns styles off.

### Statuses and device names

- [x] A status is plain text, cleaned as names are with emoji whole, which a client checks again as it arrives and the page shows as text. The den keeps it sealed with the data key, bound to its member, sends none past its end, and never logs it.
- [x] A device's label changes only from that device's own session, cleaned as names are, and reaches that member's sessions alone.

### Events and badges

- [x] An event's name and place and a badge's title are plain text, cleaned as names are, and its description the markdown subset; a client checks each again as it arrives, with the event's times, banner and badge, and the page shows them as text. The den keeps them sealed with the data key, bound to the event.
- [x] Staff make events, and members only as many to come as the owner allows each, none until they do and 10 at most; a den holds 50 that haven't ended. A maker changes, cancels and ends their own, staff those of members they outrank, and each of those, and marking Interested, counts toward the member's writes.
- [x] An event in a staff-only voice channel reaches staff alone, with its banner and its badge, and its count of interested holds only those who see it. Nobody sees who's interested, `event.started` goes to them alone, and the den forgets them as the event ends.
- [x] An event the member can't see and one that's gone get the same answer, and a card for an event to come that the member's Dens keeps is drawn from what it keeps, without asking the den.
- [x] Only staff attach a badge, change it or take it off, until its event ends; its picture is checked as an emoji's, and a move out of a voice channel is refused unless the badge goes with it.
- [x] Earning a badge writes the award alone, who earned which badge and when, which says they were in its call; the stretches are timed in memory. A member's badges travel with their profile card alone, only those whose events the viewer sees, and one they hid in nobody's copy but their own, which a client checks again.
- [x] Nothing about an event or a badge is logged but IDs and counts.

### Staff's tools

- [x] The audit log and when members were last seen answer staff alone, from the den's routes, and nothing of either goes over the socket; a member gets `403`.
- [x] A line holds no message's text and nothing of a DM, where staff can't act, nor what a member does to their own; whose message staff deleted is the one thing a line keeps that a delete otherwise drops.
- [x] What a line says beyond who and when, names as they were among it, is sealed with the data key, bound to the line, and the line goes 90 days after it's written, by the den's timer.
- [x] A client checks each line's IDs, kind, names, changes and emoji as a den's answer, and the page shows them as text, a kind it doesn't know by its name.
- [x] Last seen is told by its day in UTC, less than presence says, and only of members still in the den.

### Person links

- [x] Person links are this install's alone: kept in its `person_links`, unsealed at rest as IDs are, in its backups and never in a den's export. No route sends them to a den, and nothing of them reaches the member's other devices.
- [x] A link is the member's word alone, which nothing proves: it merges what the page shows, each den's thread keeping its own keys, hold, read position, disappearing time and verified check, and no check crosses a link.
- [x] A merged conversation's box follows the den the newest message came through, so a link made by mistake, or to an account that took someone's name, sends the member's next message to that account. The line over the rows and the box name the den, with its host; the picker shows each den under its name and host, lists members by name with none first for a name like the account's, fifty at most with a box to find the rest, and asks before it links, naming both accounts, each with its den and the den's host, and taking no Link for half a second after the pick; and Separate in a row's menu names no den.
- [x] A link names a member by the ID their den gives them, so a den that gives the ID to someone else moves the link with it; the DM's own hold on changed keys is what tells the member.
- [x] The service links only two accounts in two different dens, neither the member's own, each a member still in a den this device is in, and a person holds one account a den. `people` lists no account of the member's own and none in a den this device is signed out of or removed from. A den's accounts go in the write that forgets a den left or removed, and at start for a den the install no longer keeps.

### Blocking

- [x] Whom a member blocked is kept in their record, sealed on this device and on the den, and written with it every hour whatever changed, so the den learns neither whom nor when, though it could guess from a DM never marked read. No route or event tells a den, and the member blocked hears nothing.
- [x] An entry counts in its own den's record alone, so no den can block or unblock someone at another. A den that replays an older record changes nothing, since the later choice stands, and one that withholds it keeps a block from the member's other devices alone.
- [x] An entry read from a record is held to a member's ID and a time in bounds, and a block of someone new is refused past 2,000.
- [x] Nothing about a block is logged.

## Messages

### Emoji

- [x] An emoji's name is the den's rule's, `a-z`, `0-9` and `_`, which a client checks again as it arrives, and the page shows it as text and as its image's words; it builds an emoji's image address from the image's ID alone.
- [x] The den takes as an emoji only a still image every page draws, or an animated GIF, at most 128 pixels each way and 256 KiB, or animated the size its owner set, 128 KiB to 2 MiB, an upload of staff's own waiting to be used; and refuses one past the owner's count. A badge's animated picture holds to 512 KiB whatever the owner set, and a client holds to 512 KiB for a den that sends no size. A client fetches every emoji a den lists, and takes no emoji's file larger than 2 MiB.
- [x] An emoji's image is the den's: deleting the emoji takes it, and retention, the sweep of waiting uploads and its uploader leaving leave it.
- [x] A page shows the den's emoji from its install's cache alone, which fetches all of them ahead of their use, so the den doesn't learn which showed, in a DM or anywhere, but of one it withholds: an emoji whose fetch it fails, or whose file is over 2 MiB, is asked for again as it's shown.
- [x] The list of Unicode's emoji is made from inputs pinned by SHA-256, and CI makes it again and fails on a difference.
- [x] Nothing about an emoji is logged but IDs: who added or deleted which.

### Reactions

- [x] A channel's reaction carries no text: the den takes one of Unicode's emoji from the list, or one of its own emoji by ID while emoji are on, and a client checks each again as it arrives; the page shows a den's emoji by its image's ID alone.
- [x] A DM's set is sealed with the DM key, bound to the den, the DM, the message, the member, the key and its revision, and padded to one length; a client keeps only emoji from the list and names a den's emoji may have, and drops anything else, so a hostile partner or den puts nothing in a chip but an emoji, or a name of `a-z`, `0-9` and `_`, as their DM's text could hold.
- [x] A message holds at most 20 different emoji and 10,000 reactions, and each reaction counts toward its member's writes; staff take only the reactions of the members they outrank, and a DM's are its members' alone.
- [x] A DM's set changes only against the revision it was made against, so two devices never drop each other's reactions.
- [x] A reaction in the clear never lands on a sealed message: a client applies a channel's reaction only to a message of the event's channel that isn't sealed, and shows none on a sealed one, so the den puts no chip on a DM's message.
- [x] Nothing about a reaction is logged but IDs, and only staff's: who took how many off which message.

### Polls and @everyone

- [x] The den sends a poll's totals and who voted for what to nobody sooner than its rules allow: in history and what changed while away, as the member asking may see it, and in its events, each batch to an audience of those who may see it, until the end; and a vote after voting is final.
- [x] A poll's choices are plain text, cleaned as names are, which a client checks again as it arrives, with its tally, and the page shows as text; an event whose tally doesn't fit its poll changes nothing. Its choices are sealed at rest with the data key, as its question is, bound to its message.
- [x] A vote and an early end each count toward the member's writes; only a poll's author ends it, and nobody edits one.
- [x] Only staff's @everyone mentions everyone, and only while staff put it there; nobody new takes the username `everyone`.
- [x] Nothing about a poll is logged but IDs: who ended which early.

### Forwarding

- [x] A forward uploads the text and each file again as the member's own, stripped again and sealed anew under a key of its own where the place is sealed, with no author, reply, URL or hostname. A forward from a text channel carries `forward_source` as `(den_id, channel_id, message_id)` alone; forwarding a channel message into another den reveals the source `den_id` to that destination den, allowing cross-den correlation of membership by den owners comparing notes. `forward_source` is the sender's claim, not den-verified fact: the den checks only its shape, while the author stays the forwarder and clicking a visible chip opens the real message or shows it is gone.
- [x] Forwards from a DM or notes never carry `forward_source`, even when re-forwarding a channel forward that landed in a DM or notes; re-forwarding a channel forward points to the channel message forwarded rather than chasing hidden chains.
- [x] A sealed place's `forwarded` mark and `forward_source` go inside the seal (`DMPayload`), so the den learns neither: the den refuses `forwarded` or `forward_source` outside the seal on a DM or notes, `CheckMessage` rejects an unsealed `forward_source` on a sealed message, and `openLocked` clears both before opening the payload. What's sealed isn't padded, so a file's sealed size, the text's size, and timing can still correlate with a message the den holds.
- [x] The page resolves `forward_source` only against local state for joined dens and visible text channels: unjoined dens show `Forwarded from another den` without exposing the den ID or making any request, hidden or deleted channels show `Forwarded from another channel` without querying the den, and clicking a visible chip opens only inside Dens without exposing a URL.
- [x] The place's limits hold before anything goes: a place the sender's Dens doesn't hold as a text channel or a sealed place, whose files would go up unsealed, a sealed one with no key to send under, as a DM that holds, a file over its den's size, sealed where the place is, or past the member's space or the den's, sends nothing, and an upload made before a later failure is dropped.
- [x] A forward is its sender's to delete, not to edit, tick or share, at the den and in the sender's Dens. Its sender takes a file off it, and puts none on it or in another's place. An older Dens of the sender's can still edit a sealed one, which drops the mark and source.

### Collections

- [x] Collection names are sealed at rest with the den's data key, bound to each row's ID (`den_collections.name:<id>`), cleaned to 1–50 runes on both sides, and rendered as plain text on the page.
- [x] Personal collections store non-E2EE metadata (collection names and saved message IDs) on the den while DM and Notes message bodies remain end-to-end encrypted; any request by another member for a personal collection ID fails closed with `404 not_found`.
- [x] A personal collection's link to another den's message is kept in the clear at the den that keeps the collection: the other den's ID, the channel's, the message's and when it was saved, so that den learns which messages of which den the member saved, never their text. It checks a link's shape alone, refuses one that names itself, counts links toward the 200, and leaves the other den's ID out of a failed request's log line. A client asks a den without `collection_links` nothing of links, on any route, and checks every link and link event against that den's own ID.
- [x] The page resolves a link only as its card comes into view, only through a den this device is in and a channel in that den's state, fetching what the member could read there anyway, and draws it in that den's context. A den that shows links the member never saved, or hides ones they did, reaches nothing more: a den's collections start at most 400 of those fetches and one more every two seconds, for the page's life, however the den swaps its links or has their pane made again; gone and out of sight read alike, a message reads as gone only on the den's own answer, never on a page the service read from what this device kept of a den that isn't connected, and a link leaves by Remove alone.
- [x] The Save picker asks a den other than the message's own nothing until the member presses one of its rows, so opening it tells no den which message of another den the member has open; a den has no route that answers which collections hold a link.
- [x] Shared collections inherit their text channel's visibility and Hub audience, refuse messages from other channels, enforce `who_adds` (`staff` vs `everyone`), and audit staff CRUD plus staff removal of another member's item (never personal collections, never message text).
- [x] Both `GET /api/collections/{id}/items` and visible counts (in `ready`, `GET /api/collections` and events) filter through current channel/DM/Notes visibility and disappearing-message expiry, so losing a role hides gated items and drops counts immediately.
- [x] Per-scope bounds (20 shared per text channel, 20 personal per member per den, 200 items per collection) and write rate limits hold at the den; the client checks every collection, item and event from the den before keeping or showing it, and cascades deletes on message, channel or member departure.

## Sync

### The client's cache

- [x] Everything cached is sealed with the data key, each message and file chunk bound to its den, its ID and its place; a chunk that doesn't open drops its file, and a cache under another key or of another format is emptied, never read.
- [x] Deleted messages and files leave every client's cache: at once while it's connected, and from the changes since its version when it comes back. The den's change log holds IDs and channels only, for 30 days.
- [x] A cached message stays under its own channel: one the den sends again under its ID as another channel's replaces nothing, and a row that names another channel than the one read is no answer, so a channel's message never reads back as a DM's, in the clear, nor a DM's as a channel's, where a tick or an edit would send its text unsealed.
- [x] The den sends a member only changes in channels they can see now, and a client drops a channel's cache when it can no longer see it, and a den's when the member leaves, is removed or banned, or the device is signed out.
- [x] A restored den starts a new sync epoch, and a client never keeps a cache across epochs or from below the floor.
- [x] What a client keeps for good, the kinds of its channels, is kept in the cache again at once as the cache drops, since the den chooses when that is, by a new epoch or by saying its changes are gone, and a client that stopped before the state's next change would otherwise start without them. They outlast a kept state that doesn't check at a start too, which the den can have had a hand in: the rest goes, and they go back in alone.
- [x] A den never gives an ID out twice, even after a restore, which moves its counters on past every ID it gave out, so a link names one message for good.
- [x] Compressed frames are held to the same limits as plain ones, as they inflate, and the cache keeps no file over a quarter of its size.

### Disappearing messages

- [x] A message's time is fixed as it's sent, from its channel's as the den reads it within the send's transaction, and an edit leaves it; a client takes a time only on a sealed message, and only after its sending.
- [x] The den deletes each at its time with `secure_delete` on, its files off the disk and its reactions with it, and as it starts what passed while it was stopped; each member's Dens lets its copies go at their time by its own clock, connected or not, and keeps out a copy past it, and the page drops one as well, neither waiting on the den.
- [x] Setting a time counts toward the member's writes, and is logged by IDs and the time alone.

## Notifications and sounds

### Notifications

- [x] Notifications stay off until the member turns a kind on, and the settings are the service's, which only a paired browser changes.
- [x] A notification's text is plain text from the start of the message: no markup reaches a notification service, whose markup a member's text is escaped for, a spoiler never shows, and control and format characters go; the member can leave the text out.
- [x] Nothing about a notification is logged but its IDs.
- [x] A channel's level, a mute and Do not disturb stay on the install, and the den hears nothing of them; a level or a mute is kept only for a channel the member's view holds, and a level only for a text channel's.
- [x] A click opens only the page, at an address the service builds from IDs the den gave it; the Android shell loads only a path of the page's form, and a pairing link is made at the click, never kept in a notification.

### Sounds

- [x] A member's own sound stays on their install: the client router alone serves and takes it, its writes behind the `Origin` check, and it's served as the audio it is, sandboxed and never cached.
- [x] The service takes only audio, by its own look at the bytes, of at most 1 MiB, and keeps it sealed with the data key, bound to its sound.
- [x] Nothing about a sound is logged but which sound changed.

## Files

### Files and retention

- [x] Smaller copies are made on the sender's machine, a photo's by the module and `internal/media` and a video's by the module, or by the browser and muxed by the module, and the den checks them like any upload: images for metadata, and video stripped again.
- [x] Only a file's uploader deletes or swaps it, and a replacement counts against the space its file frees only to take that file's place. A swap's upload names its file's channel, which the client decides sealing by from the kind it kept, and a file the den lists under another channel than its sealed message's offers no swap.
- [x] Retention deletes for real, in channels and DMs: rows with `secure_delete` on, files off the disk, and clients drop what passed the period.
- [x] An animated picture is made on the member's machine, in Go, and refused past its budget before any of its frames is decoded; the den checks it as any upload, and takes one only as a GIF of a picture's sides and size.
- [x] A video's frames for an emoji come from the module's worker, bounded before it decodes and while it does: the file's size, the clip's length, the frames kept, their side, the pixels of the frames it hands out, and those of the packets it's given and of the pictures its decoder allocates, each to three times as many, since a decoder decodes pictures it never hands out, as many as a packet holds. What FFmpeg decodes as it opens the file, and slices that decode a picture again, which allocate nothing, are bounded by the job's deadline alone. The service checks every record the module hands back before using any, each frame's size, pixels and time and their count, and refuses an answer that isn't what it asked for; the GIF is then made in Go as any animated picture's is.
- [x] A container's crop is applied only where its sides, each pair summed in 64 bits, leave something of the picture, by one check: the stream's size for a video's size and the crop the page's copy is told, each frame's own where the module crops it. One that doesn't is no crop for any of them.
- [x] The module's fuzz fails on a memory trap, a read or write past the module's memory or a call through a function pointer to no function of its type, as on AddressSanitizer's reports from the native build, whose 64-bit sizes can keep it from a bug the module's 32 bits reach.

### Spoilers

- [x] In a DM a file's mark goes inside the seal, beside its name, so the den never learns which are spoilers: the den refuses one outside the seal there, and a client one the den set on a sealed file.
- [x] In a channel the den keeps the mark on the file, which an edit can't take off, and a file swapped into a spoiler's place is one too.
- [x] A spoiler shows covered, whatever its kind, naming nothing of the file, its name among it: a photo or a video as its preview blurred, nothing of a video playing before it's shown, and any other file as a card. The viewer leaves it out while it's covered, and a link in a spoiler draws no event's card.
- [x] A covered text spoiler covers what's in it, links, mentions and chips too, whose own colors would show through, and holds it inert, so a link in it takes no focus and shows no address on hover, and an event's chip asks for nothing until it's shown.

### Media

- [x] ffmpeg runs only as the translated module, in a worker process with a memory cap, a deadline and a lower Go stack limit, reaching nothing but the functions Dens gives it.
- [x] The module's memory is a slice with no spare capacity, so bulk memory operations trap past its end.
- [x] Dens's C in the module is fuzzed with damaged files under AddressSanitizer in CI, beside the module.
- [x] Stripped files of every kind Dens takes are checked by a reader independent of FFmpeg, exiftool, in CI.

## End-to-end encryption

### Sealed channels

- [x] A sealed place is a DM or a member's notes, which the den can't read; a place several members read is a channel, which the den reads.
- [x] A channel's ID keeps its kind for good: a client remembers the kind of every channel it held or opened, deleted since or not and across its cache, and takes one that comes as another, relabeled or deleted and made again, in an event or a snapshot, as the den breaking the protocol. What's sent to an ID that was a DM or notes is sealed, or fails, as does a message, an edit, a tick, a reaction, a file for a channel, a file's change or a forward from there while the client holds no state for the den, and a message that comes there in the clear shows as one that doesn't open, keeping nothing the den wrote in it; one the client kept as a group DM's, which an older den listed, gets nothing, and everything naming it is dropped unread. A device that never held a channel has nothing to hold it to.
- [x] The page asks for a message's file where it shows it, the message and its channel, and a file in a DM or notes opens only with the key of a message the client opened that names it: never as the den's bytes, though a client holds no file's key from a reconnect or a restart until the page loads the message again, and fails it meanwhile. A cache holds a file only for a request under the message and channel it kept it under, or under neither for one naming neither, and keeps a file asked for under no message only as a picture's or an emoji's. What a v1.15.0 client kept under a message before it updated is served as kept.
- [x] An edit, a tick, a forward, a reply and a file's swap or removal in a DM or notes act only on the message the page showed: each gives back the service's token of it, and the client refuses where the row the den lists under the ID is another message, or for all but a reply an older revision of it than the one shown; a later one is a change the member sees first, for an edit and a forward. It checks the row it then acts on, whose keys open a forward's files. One with no token is refused, and the den's answer reaches the page only where it is that message's, above the revision written over. The token reaches neither the den nor a log.
- [x] A reply in a DM or notes names its target inside its seal, and a message that replies to none says so there: a client shows a quote only where the den's preview is of the message named, none on a message that doesn't open, which nothing replies to either, and none in the clear on a sealed message. A message an older Dens sealed names nothing, so its target is the den's word, as is a newer one's once an older Dens edited or ticked it.

### Identities

- [x] A member's identity comes from their seal by HKDF, salted with the den's ID, under a label for each key, so the den holds nothing that makes it, and a member's identity at one den says nothing of them at another.
- [x] The den takes an identity's keys only as keys of their kinds and sizes, and a client takes a member's keys only where they hash to the identity it kept for them.
- [x] A client keeps each member's identity on first use and checks every one it meets after against it. A change shows wherever that member does and takes their mark, and where they were verified the DM holds: the service seals nothing to them, a message, an edit or a reaction, until the member compares again or sends anyway.
- [x] A hold lifts only by the member's choice, on whichever of their devices: the record keeps the identity they sent anyway at, two devices' records merge held where either holds unless either compared or sent anyway at the identity kept, and the trim keeps a held member as a verified one, so a device that never held, as one signed in since, lifts nothing. A device holds only once it has read a record that does, so one signed in before the holding device's next write, or given an older record by its den, seals to the changed identity meanwhile; an older Dens of the member's holds as it did; and a device offline since it sent anyway at an identity lets go of a later hold at that identity, should the den show it again.
- [x] A code comes from the identity's hash, the member's ID and the den's ID by 5,200 rounds of SHA-512, and is checked against the identity kept, never the den's, in constant time; a member's own digits are refused, and comparing asks nothing of the den.
- [x] The record is sealed with a key from the seal, bound to the den, the member and its revision, its length first and padded to a power of four from 16 KiB, and written each hour from a moment picked at random, whether it changed or not; the den checks its size and revision alone, and tells the member's own sessions of it. Each device keeps its copy sealed with the data key.
- [x] A DM's key is 32 random bytes sealed to each member's identity with HPKE, bound to the den, the DM, its ID and the member. A client uses one only where its maker's identity signs its statement, its maker's keys hash to the identity named for them, it names the identity kept for each member, and the copy opens to the key it commits to.
- [x] The den takes a key only where it names the identities published now and its maker's signature checks, keeps one live key a DM, and gives each member their own copy alone.
- [x] Starting over takes the den password.
- [x] Nothing about identities, codes, the record or keys is logged but IDs: never a key's bytes, an identity's hash, a code's digits or the seal.

### Starting over and the seal

- [x] Start over everywhere asks a password a den and starts each over by that den's own start over, so no den gets a verifier of another den's password unless the member ticks Same for all; for a den it couldn't finish it keeps no secret of its own, only a flag.
- [x] From the first den done, the new seal is the install's and every other den is flagged, in one write, so a stop between dens leaves each of the rest saying it waits. A start over isn't tied to the page that asked for it: what a den took is kept though the tab closed. A stop before that write leaves no den flagged and the first den on a seal nobody was shown, which that den's Show key gives; the member presses again.
- [x] Finish is the waiting den's own start over: a new seal of that den's, shown once on a screen only Done closes, which is the install's from then on. No seal is kept for a waiting den to be given later, and none is taken for it on the den's word. The install's seal can come to be one some den holds already, so a den given it could stop waiting with nobody shut out, and one den's word would have reached another's recovery. A start over keeps the den's new seal and ends its wait in one write, and Finish reads the wait under the lock a start over holds, so a stop leaves no den that started over saying it waits, and the second of two finishes starts the den over no second time.
- [x] What Start over everywhere can't do, which the guide says: it reaches only the dens this device is in and isn't signed out of, and a den it hasn't finished at goes on using the seal the lost device may hold, with that device still signed in there, until it's finished. A den this device was signed out of at the press is never flagged, and stays on its old seal until the member resets its key there. The flags are this device's alone, so another of the member's devices says nothing of a den only it is in, and an install restored from a backup made before the press has the flags and seals of the backup's time.
- [x] A flagged den this device signs in to again waits still. An approval ends the wait only where the seal handed over is another than the one the device kept for the den, in use or set aside: a device of the member's holds a newer seal there, so the den started over since. A recovery code never ends it: only the den's check says whether its seal changed, and a den's word ends no wait, so a den that did start over from another device shows its Finish still, at the cost of one more start over. Where the seal the device kept was already not the den's as it was flagged, as on an install restored from an older backup, an approval ends the wait though the den never started over since, as one does at a den restored to an older check from a device holding the older key, and the den stays on its old seal until the member resets its key there.
- [x] The install's seal follows a den's: where a seal the member types takes the place of the one this device kept for that den, in use or set aside, and that one was the install's, the new seal becomes the install's, and where one handed over by approval or a carry does, the install is left with none, so a den joined next doesn't start with a seal the member let go. A den this device is signed out of stays on it, its seal with it, until a sign-in there is done, so a sign-in the den refuses or the member gives up changes nothing. A device that signs in to a den again with a recovery code, the seal typed after it, or after the member removed the den from it, keeps its install's seal for the next den it joins. A den that serves an older check, as one restored from a backup does, has the older seal become the install's once the member types it there, and leaves the install none once they approve this device from one of theirs that still holds it.
- [x] A den's `seal_check` is its word alone, so a seal it doesn't match is set aside, never deleted: checked as each `ready` lands, never against the state the cache kept, the device publishes no identity from it, seals and opens nothing with it, hands it to no device, keeps it on disk, and uses it again once the check matches it. A den that lies about its check can so stop a device using its seal there, and keep the member from typing it in, which is checked against the same check, until it stops; it can't make the device lose a seal, or use any but the one it kept for the den.
- [x] One change of seals runs at a time on an install (`startOverMu`): a start over, a seal typed, one an approval or a carry hands over, a recovery code's sign-in, which lets the den's seal go, and a join's reading of the install's seal, so none lands between two dens of a press, and a den's wait is read, carried and ended under it. A start over holds it through its requests to dens, so a recovery code's sign-in takes it before it asks the den, and an approved one keeps what the den gave off the page's request: no sign-in a den has taken is lost waiting for it.
- [x] What a lost answer leaves: a start over the den took, whose answer never reached this device, has the den on the new check and the device using the old seal, which may publish its identity there again, until the den's next `ready` sets it aside. No device then holds the seal the den's check is for, and the member starts over there again, by Finish where the den waits. A `ready` the den made before a start over, taken in after it, sets the new seal aside the same way until the next.

### Linking a device by one code

- [x] A code's secret is 80 random bits, fresh for each, held in memory alone and shown only after the local password or the phone's screen lock, checked and rate limited as Show key's is. No den is sent it, only its ticket and, before that, the ticket's hash.
- [x] A link opens only with the device's own key's proof over the ticket's hash and the den's nonce, so a session's token alone adds no device.
- [x] A ticket is spent once, compared by its hash, and lasts three minutes. A new password, a start over, leaving, and signing out the device that opened it end it and what it started, and the approval's write checks that device and the member's seal check again.
- [x] The handover and the carry are sealed under a key the secret is mixed into, and the new device proves the secret over its own label before the member is asked, so a den that swaps keys or the label ends the link before Allow shows.
- [x] Only the device that opened the link is told of its request and may answer it. Both devices drop the secret and the keys ten minutes on by their own clocks, whatever the den says or leaves unanswered.
- [x] Not me undoes an Allow, one that failed, is still out or was just heard: it refuses the request, asked until the den answers or this service stops, and ends any carry, asking each den up to three times to take back the key vouched for there. Closing the dialog any other way leaves an Allow standing. Where the den took the Allow, the device is signed out, but was handed the member's seal there, and those of the dens a carry had brought by then: only a start over makes that key useless for DMs to come.
- [x] A code read is hostile input, and starts a sign-in whose den and username the new device shows while it waits. The seal it's handed is that den's alone, and never the one the install starts new dens with: replacing that one leaves the install none.

### Signing in once

- [x] A carry's key comes by HKDF, under a label of its own, from the key of an approval's exchange that the member's digits checked, copied under the lock that sees the approval live and never made from a key cleared to zeros. The approving device keeps it only once the den took its approval, the new device only once it's signed in, each in memory alone, until the request's end or ten minutes by its own clock and a request of the carry's then out, the approving device letting it and the recovery keys it boxed go before it takes any key back; a recovery code, an invite or a den carried into makes none.
- [x] A carry's box is Relay's size, sealed under its key and bound to the den of the approval, the new device's key ID there and its direction, so one read back to its sender, or in another den or carry, opens nowhere; the den passes, drops, delays, repeats and reorders them, and forges none. Only the new device repeats itself, and a `left` is final for its den on both.
- [x] A carry starts only with the approving install's local password or the phone's screen lock, checked and rate limited as Show key's is, and its offer names the new device by the label in a box that opened under the carry key, never by the den's word.
- [x] In the Android app with no local password, a DM recovery key shown or reset, a code for a new device, an approval by digits, a carry and a first local password each wait for the phone's screen lock, asked for by Android's own prompt. The service names the act and takes one answer to its random ID within a minute, for the request that waits alone; the page can start an ask, and can't answer one. With no screen lock set, none of them happens.
- [x] The den registers a vouched key only with the calling device's own key's proof over a nonce of the den's, the den, that device's key ID and the new key, under a context of its own, so a session's token alone adds nothing and a sign-in's proof vouches for nothing; only where the seal check sent is the member's and the calling device still theirs, in the write that registers the key, so a start over or a new password before refuses it and one after deletes it; never a key already registered, and never past 32 devices a member. It announces the key to the member's sessions as any new device.
- [x] The approving device vouches only where its seal in use for the den is the one it handed over, read under `startOverMu`, one key a den a carry. As the window ends it takes back every key it noted before asking, which the den deletes only where it never signed in: a vouched key is last seen a millisecond before it was made, and a sign-in or renewal writes the later of now and when it was made, so a den's clock stepped back makes no key used since read as unused. A den before v1.19.0 wrote the time alone, so step 27 puts every row it left seen before its making at its making, and the mark is exact from there.
- [x] The new device keeps a den only on a login that succeeded, at a den that proved the ID the carry named, and keeps it as an approved sign-in is kept, under the same locks and seal rules, its seal checked at `ready` as every den's is; where it came to hold the den another way meanwhile, it signs the carried key out.
- [x] A device adds a device: whoever holds one of the member's device keys at a den registers keys of their own there with no den password, though not with a session's token alone. Each shows in the member's Devices, announced to their other devices, and counts toward the 32. Signing that device out leaves what it added; what signs out every other device does, a new den password, a recovery code's sign-in, a start over at that den or leaving it, and Start over everywhere at the dens the pressing device is in and signed in to, though the holder can sign that device out of a den first. The den password is what a device with no other to vouch for it needs.
- [x] The first den's one guess wins more: a den in the middle of the approval that guessed 16 digits, one in 10^16, takes every den the approving device then brings, with its seal there, where the approval alone gave it one; the new device then never shows it's signed in, and the offer says to go on only once it does. A den that keeps the approving device on an older seal check than the member's newest has that older seal reach the new device's row for it, by a carry as by an approval.
- [x] A carry brings what the approving device has as the member starts it: a den offline there, signed out, waiting for a start over, with no seal in use there, or without `vouch` is left for a sign-in by hand; one that device isn't in is named nowhere, and one joined after the start isn't brought. A den that comes to wait for a start over between the approving device's check and its request is brought with the seal it has.
- [x] A key can stay at a den with nobody holding it: vouched and unused where the approving device stopped, was signed out of that den or removed it before the window's end, or where the den answered none of its three asks, twenty seconds apart; used once where the new device stopped between the den's answer and its own write, or where it held the den another way by then and the den answered none of its three asks to sign the key out; approved and never connected where a sign-in by hand lost to the carry. Each is a row in Devices the member signs out, counted toward the 32. One that never signed in is no device to approve a password's sign-in, so a member it's all that's left of at a den signs in there by a recovery code.
- [x] A den that signs a new address as the new device comes to sign in has that address checked once a minute and by a connection's rules (see [Den identity and moving domains](auth.md#den-identity-and-moving-domains)): none by plain `http` from an `https` one, none on this computer from one elsewhere, and no redirect followed, so a carry gives a den no address to aim the device at that a connection doesn't. Approving the same device again, as a den that goes on listing its request has the member do, keeps the carry there is, with the member's answer and the keys it has to take back.
- [x] Each device keeps the window by its own clock, so clocks apart cost dens brought late, never a key: the new device keeps a den only on a login that succeeded, and the den alone says whether a key went unused.
- [x] What the dens learn of a carry: the first den, that one ran, from its boxes' count and times about how many dens the approving device keeps that the new one isn't in, how many of them it brought, and whether and when the member answered; each den brought, that its member approved a device at some other den, not which, the new device's label, and at its sign-in its address, as at a sign-in by hand, or from its key taken back that the new device never signed in there. Dens one person runs can match the label and the address across them, as they could a sign-in's by hand.
- [x] Signing the new device out of the first den leaves it in the dens it was carried into: each den's Devices signs it out there.
- [x] Nothing about a carry is logged but that it started, with its count of dens, each vouch's and keep's outcome and a key's taking back or signing out that failed, with a den's error, and on the den the member's ID; never a key, a seal, a box or a label.

### Notes to self

- [x] A member's notes are theirs alone: the den shows the channel to them only, one each, and a client takes only one, naming them.
- [x] Their key comes from the seal by HKDF, salted with the den's ID under a label of its own, made by the member's own Dens; the den holds nothing of it, and takes in notes only sealed messages, each naming the channel as its key.
- [x] A note is sealed as a DM's message is, bound to the den, the channel, its author, its nonce, the key and its revision, and one that doesn't open shows as lost.
- [x] Leaving the den, a removal or a ban deletes a member's notes, with their files.
- [x] A Dens speaking version 1 or 2 of the protocol gets nothing of notes.
- [x] Nothing about notes is logged but that a member opened theirs.

## Calls

### Voice

- [x] Only members who can see a voice channel join its call, and a call ends as soon as that stops.
- [x] The local service writes the den's media addresses into every offer, so a den points a member's browser only where its name resolves, and takes the browser's candidates out of every answer, and the addresses in its connection, RTCP and origin lines, so the den never learns members' local addresses.
- [x] The page's peer connection names no STUN or TURN server, and its `Permissions-Policy` grants the microphone to the page alone.
- [x] The local service passes the page only offers within 32 KiB, of audio and of the video [Screen share](#screen-share) allows, and the den takes only answers that fit its offer, within 32 KiB.
- [x] The den forwards only Opus, under its own headers, at most 256 kbps and 500 packets a second from each member.
- [x] The media ports drop packets for no call, close a TCP connection that doesn't name one within 5 seconds, and hold at most 128 TCP connections.
- [x] Pion's log messages, which name addresses, stay out of release logs.
- [x] Only staff of a higher rank disconnect or mute a member, and the den enforces a mute by forwarding nothing from them.
- [x] A held call resumes only on a socket of the device that held it, within 30 seconds, and a socket the den closes for good ends its call at once.
- [x] A call that ended while held stays ended: its resume gets the reason, never a new call.
- [x] Push to talk's ring reaches the call's members alone, never lights for a member muted or staff muted, and lights at most five times a second.
- [x] A member's Away is their own mark, which everyone who sees the call sees, as their muted one; the den takes it only with that one, enforces neither, and keeps it with the call in memory, never written.
- [x] A den takes no join that doesn't say it seals, and passes each member of a call their copy of another's key alone, while both are in it, from a member's frame for the call their socket holds, at most 30 in 10 seconds a member.
- [x] A member's Dens takes a call key only once its statement names their own identity, its signature checks against the identity kept for its maker, and its copy opens to the key it commits to; copies, commitments and statements have contexts of their own, apart from DM keys'.
- [x] The page seals a sender before its track goes on, so nothing leaves in the clear, sends nothing before it has a key, and drops every frame on a member's track that doesn't open under their key, on its track, once, the soundboard's alone passing in the clear; its tests take RFC 9605's own cases. It seals every sender in the task its offer was applied in, puts a track on no sender sealed later, and stops, within about a second, a sender its browser sends around its seal anyway; its tests take a peer connection that treats a late transform as Chromium does.
- [x] The browser holds a call's keys only while it lasts, and the service and the logs name keys by their IDs alone.

### Screen share

- [x] The page's `Permissions-Policy` grants screen capture to the page alone (`display-capture=(self)`), and the page asks the browser's picker to leave out the Dens tab.
- [x] The local service passes the page audio only as Opus and video only as VP9 or AV1, so a den can't have the browser decode any other codec. The den offers VP9; AV1 passes too, so a later den can offer it without breaking older clients.
- [x] Only members of a call watch its shares, and the den forwards a share only while its member shares, only VP9 from their screen's section, under its own headers, within the den's share bitrate.
- [x] A staff mute ends a member's share, and the owner's limits cap the shares at once, a share's viewers and its bitrate, which the den enforces.
- [x] The call's window is `/call-window`, an empty document the client listener serves under the page's headers, as any visitor gets it, with no script or stylesheet of its own; the page fills it once it has loaded, with the call's pane and none of its menus, and loads nothing there but what the page does, from its own origin: the stylesheet, the name fonts and members' pictures. Its title is fixed, so no den's names reach the browser's history, and no share is asked from it. It closes with the call and the page, and as it reloads.

### Soundboard

- [x] A sound's file opens for staff alone, by the den's check of who asks, and members get its name; the page hears a sound only on the call's track.
- [x] The den takes only Opus in Ogg, stripped by the media module as any audio is, which it reads itself, one stream in mono or stereo, every page's checksum checked and every packet at most 4 KiB and 120 ms, within the owner's longest and the size its length allows; and it plays only what it checked, under headers of its own.
- [x] One sound plays in a call at a time, a member's next only after their wait, and playing counts toward their writes; a staff mute ends their sound, and leaving ends it.
- [x] A sound's file is the den's: no message, profile picture or replacement takes it, and deleting a member or a message, retention and the sweep of waiting uploads leave it; a database bug that would delete it fails on its foreign key rather than leave a sound with no file.
- [x] Nothing about a sound is logged but IDs: who added or deleted which, and who played which in which channel.

### Watch together

- [x] A room goes to the sockets that hold its call's members' calls, and its frames come from those alone, each from the member's budget for writes; a member staff muted changes nothing but an end or a refusal, which any viewer says, and Staff only leaves changes to staff, judged as each frame arrives.
- [x] What one member's page says speaks for the room only so far: an end needs the room's own counter, from a viewer, while it plays, any viewer's since a Staff only room without staff would stall at each end; and a refusal passes a video over only once every live viewer has refused it, so one member YouTube refuses can't run a channel's links out. A member whose Dens lies can skip videos, under Staff only too, as a viewer.
- [x] A den that lies can show its members different rooms, as it can different channels.
- [x] A channel's links are read only from a text channel the member sees, never a DM or the notes, from at most 2,000 messages; a restricted channel's links then show to the call. The den logs IDs and counts, never a video's ID or a message's text.
- [x] The client passes a room's events to the page that holds the call alone, for its den and channel, after checking each (IDs, the queue's 100 and its uniqueness, a position's bound, the viewers' count), dropping one that fails without dropping the den, keeps the latest room apart from the call's other events so a burst can't leave the page on an older one, and sends the den the page's frames only as `denproto` parsed them, for the page's own call.
- [x] The page builds the room's frame's address, and the command that turns the frame to the room's next video, from a video ID it checked, and asks the local service, not the den, for a video's title; a den's word reaches no address, command or markup unchecked.
- [x] What a frame says of one video isn't read as the next one's: a frame the page turned is unheard until it names the room's video, but for an autoplay refused, which is the frame's, and a refusal's error, kept for that report to place; the lengths it reported before are forgotten, so an end is judged by one reported since; and an error there, a refusal among them, counts only with the player's own name for the video it's of. A page whose turned player hasn't played the room's video says no end, so a den can tell it from the pages that do.

### Call records

- [x] A call's record keeps of it its length alone, as its voice channel's record, never who was in it or when.
- [x] Only staff read a channel's record and reset it, for a voice channel they see, and a call going on as it's reset writes no record.
- [x] A client takes a call's length and its record only as numbers from 0 to 100 years, and a call's start never steps back.
- [x] A reset is logged by member and channel alone.

## The helper and Relay

### Global shortcuts

- [x] The helper watches only the bound keys, and only while a page is in a call or Relay hands them to one, with no keyboard hook, and sends nothing but the bound actions' presses and releases; neither it nor the service logs them.
- [x] The helper's stream is a control request like any other: it answers only the instance's desktop user, by the identity the system reports.
- [x] The page acts on the helper's keys only in a call it holds, and never while the member types a key that types something.
- [x] Each desktop user's helper task runs as them, with their limited token; nothing of the helper runs elevated.

### Relay

- [x] A box between a member's devices is sealed under a key their seal makes, bound to the den, the member and both devices, or a carry's under its carry key (see [Signing in once](#signing-in-once)), and one size; the den passes it to that member's other devices alone and keeps nothing of it.
- [x] A box's note is taken within a minute of its time, and an answer only for the hello whose attempt it names.
- [x] A link's addresses are IPv4 ones on private networks, or loopback in a development instance: a box naming any other is refused, and the link gathers no other address, asks no STUN server and listens on nothing.
- [x] The DTLS certificate a link proves is the one its box named, so only a device holding the seal links.
- [x] Local addresses are never logged, written or given to the page, and Pion's messages are dropped.
- [x] Keys go only to an install holding a call, with Keybind relay on at both ends, and a device quiet for 300 ms holds nothing.
- [x] A computer's sound goes only while its member shares it, to the one device of theirs that asked, over the link's SRTP, and the helper reads it only while one listens.
- [x] Listening starts only at a click on the page that listens, and ends with it; the sound's socket checks the page's `Origin`, as the event stream's does, and nothing of it reaches the den.
- [x] The Android app links only once Android lets it reach its network, which the member allows; the call's button's presses go only to the device holding the member's call, as a helper's do.

### An app's sound

- [x] The helper lists the apps playing sound only while a share's picker is open, and reads one app's sound only while it's picked, each only while a page of the install holds a call, the hub's own and not Relay's keys for another device's; both end as the page's socket closes, the call ends, or another page's socket takes its place. Each pick has a number, and the hub takes the sound and the problems of the pick that stands alone; a `state` the helper can't read stops both.
- [x] The share's sound socket is the client router's alone (`/api/share/sound`), with a session, unlocked, behind the `Host` and `Origin` checks, as Relay's listening is; it takes 10 text frames a second of at most 1,024 bytes, reads through and passes over anything else, and nothing of it reaches a den.
- [x] An app's name is another program's word: without control characters, at most 64 characters, 32 to a list, drawn by the page as text, sent in frames alone, never in an address, kept by neither the service nor the browser, and in no log, problem or error, the helper's among them.
- [x] No sound but the picked app's is read. On Linux a recording opens corked on its stream alone, unable to move and asking PipeWire for no fallback, is uncorked only once the same stream, by its client and its serial, still stands under the picked name, and is dead from the moment its stream's end is read: without those PipeWire hands it the default source, the member's microphone. On Windows a process is held open, and named through that handle, before its loopback is read, the loopback is of the process that renders, not one above it, and a process is dropped while a program it started plays too, within a second.
- [x] Relay's sound and an app's go on requests of their own, and neither's pieces reach the other's taker.
- [x] A pick tells the den nothing: the app's sound goes on the share's sound section, sealed as the share's own would be, with no frame to the den and no offer.
