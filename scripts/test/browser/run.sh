#!/usr/bin/env bash
# Runs a browser check in the container setup.sh made, with this
# directory's scripts as they are now: CHECK's prep, then its driver, which
# prints OK or BAD for each thing it checks and exits nonzero on any BAD.
# Screenshots land in tester's home, named shot-<check>-*.png. The page is
# in the development binary setup.sh pushed, so a change to the page needs
# setup.sh again, and instances already running serve the binary they
# started with until a check's prep starts them afresh. The checks share
# those instances: run one at a time.
#
# Usage: scripts/test/browser/run.sh CHECK [ARGS...]
# The checks, and the arguments their drivers take:
#   calls BROWSER BROWSER       two members in a call, in its pane's tiles, and away on both
#                               pages; staff sliding a member's
#                               volume with the mouse, their menu staying put; and a member at 200%,
#                               measured twice as loud as their stream; and the call's length on
#                               both pages a second apart, in the rainbow past a short record with
#                               fireworks, its tip in the pane's header inside the pane with nothing
#                               scrolling under the pointer, and none of it with the timer off
#   youtube BROWSER BROWSER     YouTube's players, and a cover's title and channel as links,
#                               and a Short's cover and player portrait
#   share                       screen shares, Chromium and Firefox; the player minimized to a tab by
#                               the call's block, its share playing on out of sight, through the
#                               call's pane and back, and brought back where it was; a share turned
#                               down, muted, unmuted and watched again, playing where it was
#   two-shares                  two shares on the call's pane's stage, the length's tip in its header
#                               gaining the window no scroll bars, then in a player, one the probe's
#   retention                   retention, Chromium and Firefox
#   files                       managing files, Chromium and Firefox, and a photo
#                               sent as a spoiler in a channel and a DM, covered until clicked; a
#                               DM's photo swapped and deleted from Your files, with its message's
#                               token; and a message's GIF far up a channel, unfetched until it
#                               nears the screen, playing there under Always, and under the
#                               pointer with On hover
#   photos BROWSER              smaller photos and the viewer
#   videos BROWSER              smaller videos
#   webcodecs BROWSER           copies the page makes
#   cache BROWSER               the cache of other dens' files
#   history BROWSER             history read offline
#   keys BROWSER                voice keys with the helper
#   desktop BROWSER             a desktop that binds the keys, toggle deafen among them
#   answers BROWSER             answers reach the den without addresses
#   hostile BROWSER             a channel of hostile messages
#   hosting BROWSER             hosting turned on and off in the settings, the den made from the screen
#                               with no den, and its tile's tip and its list's note with hosting off
#   move BROWSER                moving the den to another computer from the settings, its tile's tip
#                               and its list's note saying so, and removing it from this one once its
#                               server is gone
#   fixes BROWSER               the small fixes: dialogs, a key's capture, the den's tile and the DMs
#                               slot on the rail, a DM's row, its menu by a right click and its ✕,
#                               the New divider, the message box, folding groups, a late-sound video,
#                               and a thin video's full screen button; and the crown and the
#                               shield at one height, a long name scrolling under the pointer, and
#                               right clicks on a message, a link, a member and a den's tile, the tile's
#                               menu by the menu key in Chromium, and its tip beside the rail; and the message
#                               bar as its box, the box growing with wrapped lines to half its pane, a
#                               reaction's chip square on a square theme, and file names on hover; and
#                               the rail and its list at 360 and 320 pixels
#   switcher BROWSER            Ctrl+K pressed as keys, the switcher listing the unread and opening a
#                               channel in another den by a few letters and back; Alt+↓ and Alt+↑ past
#                               a voice channel; Esc marking a channel scrolled up in read, at its newest;
#                               Mark all as read; a member's channel menu copying its link; and a
#                               channel's link completed from #, opened by alice, and #unknown to bob
#                               for a staff-only channel; and a voice channel's Enter opening its call's
#                               pane, from a channel, which Back returns to, and from the DMs place
#   messages BROWSER            each message's ⋯ menu by keyboard, and by touch through a long
#                               press, its delete dialog, and links to messages, in a den and
#                               from another; a link underlined only on hover and focus; a covered
#                               spoiler hiding its links; a photo forwarded to a DM and to
#                               another den, where alice and carol open it; and a DM's list of
#                               tasks ticked, edited, replied to and forwarded, on both its
#                               members' pages
#   talk BROWSER                push to talk ringing in silence for the call, a watched share gone
#                               as it ends, and the logs downloaded; and a release delay holding the
#                               gate and the rings open after the key's release, and the deafen key
#   callaudio BROWSER BROWSER   a call played as Android's app plays it, through a context
#                               made once the microphone is open, and played again on resume
#   notify BROWSER              a DM's notification from a tab in the background, its click,
#                               taken back once read, none on screen or muted; and with no tab open,
#                               the helper's through the desktop's notifications, and its click
#   audit BROWSER               alice, in Chromium, finding carol in Manage's Members by a few letters and
#                               promoting her from her row's menu, removing dave from his, and deleting bob's
#                               message and a channel; carol, a moderator, in BROWSER, reading each line in
#                               Manage's Audit log, nothing of the message's words; and bob, a member, offered
#                               neither section and refused the log
#   roles BROWSER               alice, in Chromium, creating, renaming and assigning custom roles, gating
#                               a text and a voice channel, and deleting a role with its fail-closed warning;
#                               bob, in BROWSER, gaining and losing access, never learning hidden roles,
#                               with role-filtered @ mentions, an immediate voice kick, audit lines and
#                               a 390px phone layout check
#   collections BROWSER         alice and bob exercising shared channel collections (CRUD, staff vs everyone,
#                               audit log), personal collections (lazy Saved, filter/create, channel + DM
#                               photo + Notes), role-loss hide and regain restore, Ctrl+K switcher, and
#                               390px phone layout bottom-sheet picker and Back trail; and bob in a den
#                               v1.17.0 hosts too: its message saved from the picker to a collection of
#                               Voice Den's as a link, the picker asking Voice Den nothing until a press, a
#                               press on a ticked row taking it out; its card there under its den's name,
#                               counted, Jump going to it, grey and offline with that den stopped where his
#                               install never kept the message, the message once it's back, Remove taking it
#                               out, and a fetch that failed saying so; Voice Den's messages never offered
#                               to the older den; and the picker and the cards at 390 pixels in both browsers
#   sounds BROWSER              the page's sounds in a call, as each change plays them, from
#                               a file of the member's own, quieted and off, and a DM's sound, once
#                               with the browser's popup, alone with DMs off, none muted or on screen
#   soundboard BROWSER          sounds staff add from Manage, opened from the den's name's menu, each
#                               through the clip editor, where a recording longer than the den's longest
#                               is selected by a drag and by the fields, muted, cut, undone, kept to its
#                               three seconds, turned down in part, played and added, a silent part of
#                               it refused and eleven minutes never opened; each
#                               prepared by the page, played in a call from the call's block, in the den's
#                               list and in the DMs list, and the phone's bar, received by the other page, one at a time, its
#                               player's ring lit, the rest heard by who joins partway, 0 muting it
#   pictures BROWSER            an animated GIF and an animated WebP cropped into each member's
#                               picture and banner, shown still or playing, row by row, as each page's
#                               Animations says, which starts at On hover where the system asks for less motion;
#                               and bob's a transparent GIF, its preview hidden once it plays
#   emoji BROWSER               a still emoji and an animated one added in Manage, written by name,
#                               picked and completed, with @ for members, shown on both pages, in a DM too,
#                               and large alone; the picker led by the most used, in a skin tone; On hover;
#                               a GIF over the den's limit made smaller until it fits, one that fits at
#                               no size refused in numbers until the owner raises the size, a phone's
#                               video as an emoji and a WebM refused by its kind;
#                               a renamed one's old name as text, the den's count full, and one deleted
#   reactions BROWSER           reactions from the smiley beside a message's ⋯, its menu's Add
#                               reaction, a chip's click and the row's +, through the picker; the chips'
#                               tips; a DM's, sealed, the den's emoji by name; staff's Remove reactions;
#                               a twenty-first refused; and the view held as a row above it wraps
#   polls BROWSER               a poll written in the composer, voted on from both pages, a vote final
#                               and one changed and taken back, ended early, its voters in a count's tip; and
#                               each pair of rules, the totals and voters reaching each page only as allowed,
#                               by every frame and answer the page receives
#   codes BROWSER               bob's laptop, signed in to Second Den by his first device's offer, reading
#                               what carol sealed to him there before, under his identity, no offer left on
#                               his page; a DM opened at once and written at the same moment from both pages;
#                               codes compared both ways, from the DM's lock and the profile beside it, own
#                               digits and wrong ones refused; the mark on bob's laptop within its shortened
#                               hour; and bob starting over: the line where his keys changed, his mark gone,
#                               the hold, on alice's laptop too, signed in as it holds, Send anyway lifting
#                               it on both, and his new code compared
#   disappearing BROWSER        a DM's time set from the profile beside it, its line and its header;
#                               messages a moment apart either side of a change of the time, each
#                               with its clock;
#                               a message under a time of seconds marked, then gone from both pages, bob's
#                               cache and the den's database, into its change log; and with the den stopped,
#                               a message gone from bob's page and cache all the same
#   phone [MODE...] [-- PART...]  every screen at 390 pixels, its picture and an audit of its
#                               layout, in Chromium as a phone, Firefox as a touch screen, and Firefox
#                               with a mouse (MODE chromium, firefox or firefox-mouse; all three unless
#                               given), failing on anything past the right edge, a control under 24
#                               pixels, and with a finger a list's row under 44 or a control only a hover
#                               shows; getting around the panes by swipes, a finger's never against
#                               itself after its lift in Chromium and the channel dimmed or undimmed as
#                               it passes halfway, taps and Back, the switcher
#                               from its button, and a member's channel menu by a long press; touch, a
#                               long press, a sheet's swipe down, Forward as a sheet, three lines sent
#                               and a tip's tap;
#                               and pages, the settings and Manage as lists of pages Back walks
#                               out of, the viewer swiped and zoomed, and a dialog's sheet swiped down;
#                               and the call, its pane from the bar's tap, its bar, the call's button held and tapped by its
#                               role, a member's volume in a sheet, a share docked, full screen and back,
#                               and leaving from the bar; and the emoji picker's sheet, its search
#                               at its top as it scrolls, and :par and @al completed by taps; and a
#                               message's sheet with its quick reactions, a tap reacting, the chip's tip by
#                               a long press, and the picker's sheet; and the composer's + as a sheet,
#                               a poll written in it and sent, voted on by taps, and its count's tip;
#                               comparing codes from a DM's lock; and a DM's time from its header;
#                               and Compact picked by a tap, a channel's messages a line each, a long press
#                               on one, and a spoiler covered until a tap shows it; and the notes
#                               opened from the top of the DMs list, a note sent with nothing
#                               marked unread, and the own profile card's Notes; and the events
#                               opened from the top of the den's list, Interested marked and taken back by taps,
#                               and the owner's events, their form as a sheet and Cancel's dialog;
#                               and an event's card under its link, Interested by taps, and a badge's tip
#                               shown by a tap on a profile card, within the screen; and a profile
#                               card's ⋯ as a sheet, Remove from den… reached from it; and the
#                               theme editor and the chat background's card with its Dim; and Edit
#                               profile's Name style, a font and a gradient picked; and Staff marks
#                               and the background's Hover; and Call timer, and a call's length at
#                               its row's right, its lock in the call's block's row; and the den's
#                               own sections from the cog on its page, Manage's pages headed by their names, and
#                               every button one of the page's kinds, a dialog leading with one primary;
#                               and before's first run asking about Link previews, and a Steam link's card;
#                               and Appearance as a page, each tab along its foot and each of its editor's.
#                               PART is member, around, touch, pages, call, emoji, reactions, polls, compact,
#                               notes, events, owner or before; all unless given
#   site [MODE...]              the public site's install guide, its choice of platform and each
#                               platform's page holding its own steps alone, its folds closed until opened,
#                               the Flatpak's old link landing on the choice, and the links into the guides
#                               reaching their anchors; at 390 pixels by touch and at a desktop's width with
#                               a mouse, with the phone check's audits (MODE chromium, firefox,
#                               chromium-desktop or firefox-desktop; all four unless given). setup.sh builds
#                               the site, so run it again after changing the site
#   drag BROWSER BROWSER        alice, in the first, dragging a channel out of its group and onto
#                               another's heading, and a group above another, as the den then has them;
#                               and bob, in the second, in a call, muted, dragged onto another voice
#                               channel, whose call his page joins, sealed and still muted, and Move to in
#                               his menu taking him back; and carol, a moderator, offered Move to on bob, a
#                               moderator, without Mute for everyone or Disconnect, dragging him
#   notes BROWSER               bob's notes opened from the top of the DMs list, the den
#                               making them then; a note with a photo written on his phone, the composer
#                               offering no one else's editing, poll or Spoiler; his laptop opening them from
#                               his own profile card's Notes, reading both and writing back, nothing marked
#                               unread; and the den's database holding neither in the clear, alice's Dens
#                               nothing of them
#   events BROWSER              the Events row atop each den's list, + Event for alice alone; an event she
#                               makes through the form reaching bob's page, his Interested counted on hers;
#                               one in a staff-only channel never reaching him; members let make events in
#                               Limits, bob making one somewhere else and canceling it; the event starting in seconds,
#                               his background tab's notification of it, whose click opens his events at it;
#                               Live on both pages, its end moved from the form, its start kept, then End now
#                               taking it off both and his notification back; one of seconds ending by the
#                               den's timer; and the den's database holding no name in the clear. The
#                               event's badge from alice's form; its copied link in #general and their DM,
#                               a chip and its card on bob's page, his Interested from the card; alice
#                               earning the badge in its call, bob joining and leaving at once earning none;
#                               the badge and its tip on alice's profile card; the card saying Ended; and the
#                               den's database holding alice's award alone, the badge's title sealed; and
#                               Interested colored until marked, then plain with a tick
#   settings BROWSER [PART...]  every section of the settings and of Manage opened from the list down
#                               the side, with the layout audit, every hint in them reading in a line, and
#                               bob found in Manage's Members by two letters, his row's menu opened; the
#                               den's icon cropped in Manage, on its tile on both pages, and removed; and
#                               Appearance's sizes, a photo and a YouTube player each shown at the size
#                               chosen, a large photo drawn itself over its preview; and a theme of the member's
#                               own made in the editor, saved, edited, its code copied and pasted into bob's
#                               browser, a stranger's codes refused; and
#                               a picture set behind general's messages, found there under its dim by the
#                               screen's pixels, in a second browser too, and removed; and Staff
#                               marks, the message bar's hue on a green theme of her own, and the background's
#                               Hover in both browsers; and each section held to the one frame,
#                               its groups cards, one toggle size, regular labels, every button one of the page's
#                               kinds; Manage holding what staff manage; and her own sections of the den from the
#                               cog on its page, this device renamed in Devices; and the code a block, a stranger's blocks read for
#                               what the page reads alone, and a v1.13.0 code read; and Appearance
#                               as a page, Back to the section before, its preview following each setting, and
#                               at 1900, 1100 and 390 pixels a built-in theme chosen against the page's, worn
#                               by Use, copied by Customize, edited against the preview until Save, and
#                               DaisyUI's generator's block pasted, every variable set as it gives it.
#                               PART is sections, preview, sizes, themes, codes or background; all unless given
#   names BROWSER               alice picking a font and a gradient in Edit profile, its fonts as
#                               tiles in their own faces; bob's page showing her name in them in the member
#                               list, a message, a reply's quote, a call, the DM list, a DM's header and her
#                               card, the dark end lightened on Dark and the pale one darkened on Light, by
#                               the page's styles and the screen's pixels, no row taller, her font alone
#                               fetched; a Cyrillic name in the page's font; bob's Name styles at Colors
#                               only and Off; each font's letters inside a name's box; and alice
#                               clearing her style; and her status set in Edit profile, its end picked with
#                               the mouse or the keys, beside a card framed as a preview, read under her name and on her
#                               card on bob's page, its end kept by a later save, and one a few seconds
#                               long gone there at its end
#   relay BROWSER               bob in a call on his first install, his laptop's install linked to it
#                               through the den's introduction, its stand-in helper's push to talk ringing
#                               him on alice's page, its toggle mute muting him once, the ring out within half
#                               a second of the laptop's install stopping; his Relay settings listing the
#                               laptop as linked, and by the name it's given; and the laptop, with its real helper, sharing the
#                               container's sound, a tone, which his first page plays from Listen, at the tone's
#                               level and never dry, behind another tab too, by the worklet's counts; the bars
#                               on both ends; a second page taking over, the first told; the laptop's Stop; and
#                               no address in the den's database or his installs' logs; and the
#                               laptop's page, as a phone's, holding the call's button for his call, under the
#                               name of the device holding it, which rings him on alice's page while it's held;
#                               and his DMs list holding his bar and his call in one box
#   signin BROWSER              bob's laptop signing in the older way from its page, saying at once that it waits for
#                               his other device; his first device, at a phone's width, showing the request on
#                               each pane, by the name the laptop was given; the digits typed both ways, and the laptop signed in;
#                               then his first device offering by itself to sign it in to his other dens, Second Den
#                               and, apart, Third Den, offline there, a wrong local password refused and the right one
#                               starting it; the laptop's strip line and dialog, Second Den signed in, with his DM
#                               recovery key, and Third Den left to sign in to, its Sign in filled in; Done closing the
#                               offer, and his Devices at Second Den listing the laptop; then his tablet by one code
#                               from the settings' Add a device, scanned or in Firefox typed: named on his first
#                               device, turned away by Not me, the spent code refused, and with a new one and
#                               Allow in both dens by itself, Third Den left out on both
#   steam BROWSER               Steam's cards against a stand-in for Steam: off until bob turns them on,
#                               asking nothing; each game once, three to a message, none in code or a
#                               spoiler; Small (400 px stacked) by default, and via Appearance a width
#                               on nine stops and the picture above the facts or, from 640 px, beside
#                               them, a Medium v1.22 kept still side by side; screenshots, primary fMP4
#                               trailer playback with
#                               zero CSP violations and one-at-a-time lock with YouTube; free, coming,
#                               missing; and adults-only covered and unasked until shown
#   review [PASS...] [-- PART...]  every screen for a review of the page, in Chromium at 1280 by 800
#                               with a mouse and at 390 by 844 by touch, each on Dark and on Light: the phone
#                               check's screens and those it lacks, a call with a share, the owner's, the first
#                               run, and a second device signing in. It checks only that each was reached; the
#                               pictures land in ~/shot-review/PASS. PASS is desk-dark, desk-light, phone-dark
#                               or phone-light; PART is member, more, call, owner, before or signin
#   link BROWSER                alice and bob in two dens, hers and one carol's install hosts, nobody
#                               linked: her DM at each den a row of its own in bob's DMs list, her card
#                               naming no other den; her card's Link with another account, its picker
#                               offering her account in the other den alone, found by its search, a
#                               pick asking first with both accounts, dens and hosts named, and no
#                               Link taken a moment after it, the link bob's install's alone, Also in
#                               on her card with Separate beside it, one row; linked, the picker
#                               offering nothing of a den she's in; Separate on her card, two rows;
#                               Link beside her DM, its picker over the profile; linked again from
#                               her row's menu, its picker offering the other den's accounts but his
#                               own; his DM with alice at each den, one conversation, written
#                               through the den its box names, his DMs list holding one row naming
#                               both dens and their hosts;
#                               the box starting at the newest message's den, not the address's, and
#                               the row's click going there with the box's words kept; in it alice's
#                               messages through each den in order under a line naming the den and
#                               its host, the empty box following each, holding under typed words
#                               and after a pick, moved by Reply; one ID made at both dens, and an
#                               edit, a reaction and a delete on each leaving the other's as it was;
#                               each den beside it with its Compare codes and time, in its header,
#                               and a time set at one den in the box there alone; Second Den named
#                               Voice Den, told apart by its host; Separate in her row's menu, two
#                               rows and the pane kept, the box stranded where it was aimed at the
#                               den that left, and one row again; his notes at both dens one row and
#                               one conversation at his newest note's den; alice once in the
#                               switcher, and in Forward on a message of the other den's, through
#                               the newest's den; Second Den offline in the conversation, its kept
#                               part shown, Enter at it sending nothing elsewhere, the box on it
#                               until a pick; and Start over everywhere from System with Second Den
#                               offline, its result naming no link, finished from the notices strip
#                               once it connects
#   drafts BROWSER              bob's half-written message kept as he goes between channels, its
#                               row marked with a pencil and nothing of it in the browser's storage; a
#                               reply and a photo kept; a video's upload going on after he leaves, and
#                               sent with its message, which takes the pencil; a poll kept; a DM's
#                               draft and the notes' in Direct messages; the pencil at 390 pixels; and
#                               a reload emptying them all
#   window BROWSER              the call's pane in a window of its own, its tiles fitted to it,
#                               no share or menus, the page's line in its place; a share watched on
#                               its stage, a mute pressed there and its tip closed there; the pane
#                               back as it closes, by Bring it back and by its reload; the deafen
#                               key pressed there; and leaving from it, or reloading the page,
#                               closing it
#   watch BROWSER BROWSER       the call's room: players asked for on its tile, a video added from its
#                               link, two players within the tolerance after a play, a seek by the
#                               room's key, a pause in a member's own player, which gives the room the
#                               focus back, and a late join; a channel's day of links added; next
#                               with a player full screen, which stays so in the frame it has; an end
#                               emptying the queue; the call's window waiting for Watch; Staff only
#                               leaving a member watching, their pause their own; a paused
#                               room's next video cued in the same frame, playing on the room's play;
#                               and the room in the floating player minimized, which says first that
#                               it takes the member out of the room, leaves no frame of YouTube's in
#                               the page, and comes back from its tab with the room where it stands
#   appsound BROWSER            an app's sound in BROWSER's share, picked in the share's row among the
#                               apps playing, each a tone under a name of its own: one app alone at a
#                               Chromium and a Firefox watcher, sealed, on its two sides, the others
#                               and the microphone unheard; another picked with no word to the den;
#                               an app's tracks, each a new stream; none again; nothing read before a
#                               pick, after the share or outside a call, and no name in a log.
#                               Firefox shares a screen with no sound of its own, while the member's
#                               laptop listens over Relay; Chromium's own sound gives way and comes back
#   feel BROWSER                what makes the page feel right, against a den 25 ms away each way: the
#                               row being read still while others write, react and edit above it and as
#                               older pages load; bob's own message taking its place once, its pending
#                               row the shape it keeps; a letter typed after a click on a message, the
#                               viewer's Escape and an edit landing in the message box; each dialog
#                               taking the focus, keeping Tab, closing on Escape a layer a press and
#                               giving the focus back; PageUp, PageDown and End from the box; the bar
#                               over unread messages, a channel reopened where it was left, and a
#                               quote's way back; and in a call Members at the foot's left edge, a
#                               share's mute kept and its restart watched again, a member muted here
#                               marked and still muted once they rejoin, and who is talking named in
#                               the DMs place
#   everyday BROWSER            a tile dragged into another order and put back from its menu; the DMs
#                               place's profile, of the den last shown and of the DM's; the mute
#                               buttons filling as he talks, and "You're muted" once he talks muted; the
#                               main screens at 1080, 864 and 720 pixels wide; and Sign out and Leave
#                               den from a tile's menu
#   blocking BROWSER            bob blocking carol from her card, one person to him in two dens: her
#                               messages a line a run, Show and a quote's jump, her DMs, mentions and
#                               place in the lists gone, the Blocked section, her silence in a call as
#                               his browser plays it, and Unblock giving it all back at the volume he had
# BROWSER is chromium or firefox.

set -euo pipefail
cd "$(dirname "$0")/../../.."
CONTAINER=${CONTAINER:-dens-browsers}
[[ $# -ge 1 ]] || { awk '/^# Usage:/ { on = 1 } on && !/^# / { exit } on' "$0" >&2; exit 2; }
[[ -f scripts/test/browser/drive-$1.mjs ]] || { echo "no check named $1" >&2; exit 2; }
(cd scripts/test/browser && tar -c --mode=0755 -- *) |
    incus exec "$CONTAINER" --user 1000 --group 1000 -- tar -x -p -C /home/tester/browser
exec incus exec "$CONTAINER" --user 1000 --group 1000 --cwd /home/tester \
    --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- bash browser/check.sh "$@"
