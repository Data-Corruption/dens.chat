---
title: Usage
weight: 2
aliases:
  - /docs/join/
  - /docs/logs/
---

Dens is built for independence: there are no central servers, and nothing
you need from its developer once it's installed. That's great for many
reasons, but it has limits. Each den is fully isolated: there's no
federation, and dens never talk to each other. If you have the same friend in
two dens, each den keeps its own DMs with them, though Dens can show them as
one conversation once you link their accounts (see
[Linking a friend's accounts](#linking-accounts)). If a den shuts down, you
lose touch with everyone who was only there. For friends you'd like to stay in
touch with, share some other way to reach each other, or host your own den.

## Joining

A **den** is one group's place: its channels, its calls, its members and their DMs, on a
computer run by one of them. You need an **invite** from someone there, a long
code starting with `dens1:`.

1. Open Dens and choose **I have an invite**. If you're already in a den,
   choose **+** at the foot of the rail first.
2. Paste the invite, choose **Continue**, then **Join as someone new**.
3. Pick a username, a display name and a password for this den. The username
   can't change.
4. Save your recovery codes and your DM recovery key somewhere safe:
   **Save as a file** keeps them in one file named for the den, and **Copy**
   puts them in a password manager. The key shows only at the first den you
   join on a device. Later ones use the same key, and **Show key** in the den's
   settings shows it.

You have a separate profile in each den, and no den can link it to your
others. Each den has a **Den ID**, which everyone in it sees the same:
compare it with someone already there to be sure you joined the den you
meant.

## Moving between dens

Once you're in a den, a **rail** runs down the left edge of Dens, with a tile
for each den you're in. On a phone it shows beside the channel list.

- **A tile** takes you to its den, at the channel you last had open there. A
  number on it counts your mentions in the den's channels, a dot means unread
  messages, and a speaker shows how many people are in its calls. Hover over
  it to see who they are. **Call count on den icons**, under **Settings** →
  **Appearance** → **Calls**, takes the speaker off, and hovering still says
  who's in a call.
- **A den's icon** is its owner's to set. Until they do, the tile shows the
  first letters of the den's name. A den picks its own name and icon, and one
  den can copy another's: when you need to be sure which den a tile is, hover
  over it for the den's address.
- **A tile's menu**, on a right click or a long press, has **Mark all as
  read**, **Manage** and **Add a device**, and at its end **Sign out**, for
  this device alone, and **Leave den**.
- **Your own order.** Drag a tile up or down with a mouse, or pick **Move up**
  or **Move down** in its menu. The order is this computer's or phone's; your
  other devices keep their own.
- **Direct messages**, at the top of the rail, holds your DMs from every den
  in one list (see [Direct messages](#direct-messages)). Its number counts the
  messages waiting in them. **Direct messages button**, under **Settings** →
  **Appearance** → **Messages**, gives it Dens's colors or two of your own,
  and a message icon in place of the D, on this device.
- **The +** at the foot of the rail adds another den.

Dens opens where you last were: a den, or your direct messages.

## Your passwords and keys

There's no company keeping your account for you, so Dens asks you to keep a few
things most apps don't.

| | What it's for | Good to know |
| --- | --- | --- |
| **Local password** | Protects Dens on this computer: backups, and seeing your keys | It never leaves this computer. The Android app asks for your phone's screen lock instead, and needs a password only for a backup. Once you set one, it asks for that |
| **Den password** | Signing in to a den from another device | One per den. The den never sees it, so reusing one across dens is safe |
| **Recovery codes** | Signing in when you've forgotten your den password, or have no other device | Ten per den, and each works once. You can make new ones in the den's **Settings** |
| **DM recovery key** | Reading your DMs and notes if you lose every device | One for every den you joined on this computer, unless you reset it in one den alone. Dens you signed in to by another device keep that device's key. Save each one Dens shows you, and keep them secret: they open your DMs |

On a den's page, the cog beside your name opens **Settings**, which list
that den's sections first: the last three are under **Password and recovery**.
The local password is in **System**.

## Signing in on another device {#signing-in-from-another-computer}

Every device runs its own Dens. To add a phone or another computer, install
Dens on it and open it. Then:

1. On the device you already use, open **Settings** and choose **Add a
   device**. Enter your local password and choose **Show code**. On a phone
   with no local password, use your fingerprint, face or PIN instead.
2. On the new device, choose **I already use Dens** and scan the code. With no
   camera, type the address and the code shown under it.
3. The device you already use names the new one and asks whether it may sign in
   as you. If it's yours, choose **Allow**.

The new device then opens your first den, and signs in to your others by
itself, each one your other device is connected to. Your DMs come along.

A code works once, for three minutes. Don't share it: anyone who scans it can
ask to sign in as you. If a device you don't know asks, choose **Not me**.

A den that was offline stays out, and both devices say so. Once your other
device is back in it, choose **Add a device** in that den's menu there.
Signing a device out of a den doesn't sign out the devices it signed in there:
for a lost device, use **Start over everywhere**, in **Settings** →
**System**.

### With your den password

A den or a device that hasn't been updated can't use the code. There, choose
**Sign in another way**:

1. On the new device, enter the den's address, your username and your password
   for that den. An invite to the den, even a used one, works in place of the
   address: choose **I have an invite**, then **Sign in to my account there**.
2. Your other device asks whether the new one is yours: choose **It's mine**.
3. Each device shows digits. On the new one, scan the other's code or type its
   digits. On the other, type the digits the new one shows and choose
   **Approve**. The digits prove the new device is the one in front of you.

Your other device then offers to sign the new one in to your other dens: enter
your local password there, or use your phone's screen lock, and choose
**Sign it in**. If the new device never
says it's signed in, choose **Decline**: the offer didn't come from it.

No other device at hand? Use a recovery code instead, then enter your DM
recovery key to read your DMs. Forgot your den password? Choose **Forgot your
password? Use a recovery code** when signing in: you'll set a new one, and
your other devices are signed out.

If a sign-in you didn't start asks for approval, refuse it, and change your den
password: whoever asked has it.

A device shows by its name, in a den's **Devices**, in an approval and in
Relay. To name a device, open **Settings** → **Devices** on it and choose
**Rename** beside **This device**: the name reaches all your dens at once.

### A lost or stolen device {#lost-device}

A lost device holds your DM recovery key, and stays signed in to your dens
until something signs it out. To shut it out of every den at once, open
**Settings** → **System** on a device you still have, and under **Lost a
device?** choose **Start over everywhere**. It asks for each den's password,
or one for all with **Same for all**.

- **In each den it reaches,** it resets your DM recovery key to one new key
  for all of them, shown once: save it. Your DMs and notes from before stop
  opening for you, though not for the people you talked with, and your codes
  change, so they see your keys changed, and anyone who compared codes with
  you does again. Every other device of yours is signed out there, the lost
  one among them; sign the ones you still have in again, by approval.
- **A den that's offline**, or whose password you left out or mistyped,
  isn't reset yet. Once it's connected, a line at the top of Dens says so:
  choose **Finish** and enter its password. That den gets a key of its own,
  shown once: save it too. Until then, the lost device can still read what's
  sent there.
- **It reaches only the dens this device is in.** If the lost device was in
  a den this one isn't, reset your key from a device that's in it, under that
  den's **Settings** → **Password and recovery**.

Nothing takes back what the lost device could already read.

## Direct messages

DMs are end-to-end encrypted: only you and the other person can read them, not
the den. Open someone's profile and choose **Message**; it opens at once.

**Direct messages**, at the top of the rail, lists your DMs from every den
together, the most recent first. A DM belongs to the den you started it in:
when you're in more than one den, each one says which den it's in, and
hovering over the den's name shows its address. The **✕** on a DM closes it
until its next message. On a computer, **Direct messages** opens the
conversation you last had open, and none once you close it.

The den passes your keys between you, so if it were tampered with, it could
slip in keys of its own. To be sure it didn't, compare codes.

### Comparing codes

Open the lock beside the person's name in the DM, or **Compare codes** on their
profile. Read your code out to them, and type theirs as they read it out. If
both match, nobody sits between you, and a check shows beside their name.

Compare somewhere the den can't reach: in person, on a call where you know
it's really them, or in a den one of you owns. Not this one, even if it's
yours: whatever tampered with it could change the digits there too. Be wary
of "I'm @them over there, let's compare there" for the same reason. If the
digits don't match, don't trust the DM until you've compared somewhere else.

{{% details title="Your code, calls and the check" closed="true" %}}

Each of you has a code in each den, 20 digits, the same for everyone who
compares with you. Your own code is in **Settings** on the den's page, under
**Your code**. Comparing is up to you, any time, and the den never learns whether you
did. The check shows on your other devices too, within the hour.

Calls are end-to-end encrypted too, with the same codes: the lock among a
call's buttons shows yours, and everyone in the call, to compare with right
there. A comparison holds wherever you meet them after, in
DMs and calls.
Whether the check shows beside people in lists is yours to choose, under
**Settings** → **Appearance** → **Messages** → **Verified mark**.

If someone's keys change, as when they reset their DM recovery key, the DM says
so where it happened, and their check goes. If you'd compared codes with
them, the DM waits on all your devices until you compare again, or choose
**Send anyway**, on any of them.

{{% /details %}}

### Linking a friend's accounts {#linking-accounts}

Dens can't tell that an account in one den and an account in another are the
same friend: each den stands alone. You can tell it. On their profile in one
den, or in the **⋯** of your DM with them, choose **Link with another
account** and pick their account in another den you're in. Dens shows you
both accounts, each with its den and the den's address: check them, then
choose **Link**.

- **What it changes:** your DMs with them show as one conversation (see
  [One conversation across dens](#one-conversation)), **Ctrl+K** and
  **Forward** list them once, and their profile says **Also in**, naming the
  other dens you linked them in.
- **Who knows:** only this device. No den learns of it, nor does your friend,
  and your other devices don't have it: link them there too if you want it
  there.
- **It's your word:** nothing checks that the two accounts are one person.
  If you aren't sure, ask them somewhere you trust, or compare codes with
  them in each den. Comparing in one den doesn't count for the other.
- **To undo it,** choose **Separate** beside a den under **Also in** on their
  profile, or in the DM's **⋯**. Leaving a den, or removing it from this
  device, separates its accounts too.

### One conversation across dens {#one-conversation}

A friend whose accounts you linked is one row and one conversation, once you
have a DM with them in each den. Dens puts both dens' messages together in
order, with a line where the den changes that names the den and its address.
Each den still keeps only its own messages, and neither learns of the other.

- **Which den your next message goes through** is named above the message
  box, with the den's address. It starts at the den the last message came
  through, so the two of you stay in one den. Click it to pick another. A
  reply, an edit and a reaction go to the den their message is in.
- **If a den is offline**, you read what this device kept of it, and Dens
  never moves your message to another den by itself: pick one.
- **Each den keeps its own settings**: its disappearing time, and its codes.
  The check beside their name shows once you've compared codes with them in
  every den of the conversation, and the profile beside it lists each den
  with its own.
- **Unread messages further up** than the other den's recent ones aren't
  marked read behind your back: a bar over the message box says there are
  new messages, and takes you to where they begin.
- **The order** follows each den's clock, so messages sent seconds apart
  through two dens can show out of order if the dens' clocks disagree. A den
  whose own messages crowd another den's out of view can't mark them read,
  and the same bar takes you to them.
- **It comes apart** into a DM for each den when you separate their
  accounts, or when they leave one of the dens. Nothing is lost.

A den you haven't compared codes in could slip in keys of its own, here as in
any DM. The line above each stretch of messages says which den they came
through.

### Group DMs

Dens has no group DMs. A den deletes the ones it had, with their messages
and files, as it updates to v1.16.0, and an up-to-date Dens shows none on
any den.

### Disappearing messages

Either of you in a DM can have its messages disappear 1 hour, 1 day, 1 week
or 4 weeks after they're sent: pick a time under **Disappearing messages**,
on the profile beside the DM. When its
time comes, a message is gone from the den and from everyone's devices, even
ones that were offline, with its photos and files. Anyone in the conversation
can still copy or screenshot it before then.

### Notes to self

Your notes are a conversation with yourself at the top of your direct
messages: links, lists, drafts and files you want on each of your devices.
Each den keeps its own, and Dens shows them as one conversation, with the den
your next note is kept in named above the message box. They're end-to-end
encrypted with a key made from your DM recovery key, so only your devices can
read them. Resetting that key, or leaving a den, loses the notes kept there.

## Around the den

Channels, calls, screen shares, reactions, polls, emoji, events and the
soundboard work as you'd expect. What's different:

- **Calls** open in the middle of the page as you join: everyone in the
  call, lit as they talk, the screens you watch, and the call's buttons.
  Open any channel and the call goes on, its buttons under the channel list.
  A screen you're watching follows you there in a small window. **Minimize**,
  beside its ✕, tucks the window into a tab by the call's buttons: the share
  plays on, heard and not seen, until you click the tab. With watch together
  in the window, minimizing takes you out of it until you bring the window
  back, since YouTube doesn't allow a player you can't see. The square
  beside **Minimize** opens the call again, and the arrow opens it in a
  window of its own.
  The button at the top right of the call moves it to a window of its own,
  to put on another monitor; close the window to bring the call back. That
  window has no menus: share your screen, turn someone up, play a sound or
  open **Voice** settings from the main window; it opens where you last had
  it, at the size it had. While you watch a screen or the room, **Members**
  at the bottom left hides everyone's tiles, and shows them again. A screen
  share you muted stays muted the next time you watch that person, and if a
  share you're watching ends and they start another within five minutes, you
  watch it without clicking again. While you read a DM or another den, the
  call's box says who is talking.
  The mute button fills with your voice: green while the call hears you, grey
  while it doesn't, which means your sensitivity is set too high. Talk while
  you're muted and Dens says so by the button. **Show my mic level**, under
  **Settings** → **Voice**, turns the fill off.
  **Away** mutes you and shows everyone who can see the call that you're
  away, until you unmute or push to talk. Calls are end-to-end encrypted:
  the lock among the call's buttons lists who's in the call, to compare
  codes with. Each call's length shows beside
  its channel, counted from the first person in to the last one out, and
  turns to a rainbow once it beats the channel's longest call; staff reset
  that in the channel's settings. Turn the timer off under **Settings** →
  **Appearance** → **Calls**, or keep it and turn off its **Effects** there,
  the rainbow and the fireworks. Everyone in a call hears the soundboard, and
  one sound plays at a time. Turn anyone up to 200% from their **⋯** in the
  call, or **Mute** them just for you; past 100% a loud voice may crackle.
  **Unmute** brings back the volume they had. Someone you muted shows a
  crossed-out speaker beside their name, in this call and the next. **Settings** → **Voice** holds
  push to talk's **Release delay**, a **Toggle deafen** shortcut, and **Show
  who's talking while deafened**, off until you turn it on. **Settings** →
  **Screen share** sets a share's resolution, frame rate and sound.
- **An app's sound in your screen share**: Firefox shares no sound with a
  screen, and Chromium-based browsers on Linux share only a tab's. Where Dens
  is installed on Linux or Windows, or runs as the Flatpak, the speaker button
  beside **Stop** lists the apps playing sound on your computer while you
  share. Pick one and everyone watching hears it with your share; pick another
  and the sound follows. **None** stops it, or **Browser's own** where your
  browser shares sound itself, which an app's takes the place of. One app
  plays at a time, and your next share starts without one. The browser Dens is
  in is in the list too, marked **Includes this call**: pick it and everyone
  hears themselves back. On Windows, if the app you picked opens another
  program that plays sound, people watching can hear up to a second of it;
  Dens then stops the app's sound until that program is quiet, and the list
  says why. The button shows only with **Share audio** on, under **Settings**
  → **Screen share**, and with Dens's helper running, which starts when you
  sign in to your computer. It isn't in a call's own window, and the Android
  app has none.
- **Watch together**: each voice channel has a room, the first tile in its
  call, where everyone in the call queues YouTube videos and watches them in
  step. Open it from the tile, which asks to turn YouTube's previews on if
  they're off. The queue button under the video shows the queue: paste a
  link to add a video, as many times as you like, or press **#** to add a text channel's YouTube links
  from the past day or week. Play, pause and seek in YouTube's player, by
  its buttons, its keys or a click on the video, and everyone follows; the
  next button skips to the next video. A video you watch full screen stays
  full screen as the next one starts. What the player does by itself, as
  an ad, stays with your player, and **Catch up** brings it back. Under the
  queue, **More** holds how closely Dens keeps your player with the room,
  within 3 seconds, or 2 or 10, and for staff **Staff only**, with which
  staff alone change the room and everyone else watches. A video YouTube
  won't play for anyone in the room is skipped. The room pauses when nobody
  has it open, and keeps its queue for next time. Moved to the call's own
  window, the video starts once you press play on it there, or **Watch**
  under it.
- **Getting around**: **Ctrl+K**, or the magnifier at the top of a den's
  channel list and of your direct messages, finds any channel, DM or den
  you're in by a few letters, what's unread first. **Alt+↑** and **Alt+↓** go
  to the channel or DM above or below, and
  **Esc** marks the one open read and jumps to its newest message, as
  **End** does in an empty message box, and **Page Up** and **Page Down**
  scroll the chat while you type. Typing with nothing selected goes to the
  message box. **Ctrl+/** lists every shortcut. A shortcut you set under **Settings** →
  **Voice** wins over these.
- **Finding your place**: a channel with unread messages opens at its
  newest, with a bar across the top that says how many are new and since
  when; click it to go to where they start. Come back to a channel or a DM
  and you're where you left it, with **Jump to present** at the bottom, until
  you close or reload Dens; a conversation that runs through two dens opens
  at its newest. After a reply's quote takes you to the message it
  answers, **Back to where you were** takes you back.
- **Mark as read** is in a channel's or a DM's **⋯**, or a long press on a
  phone, and **Mark all as read**, for the whole den, in the den's name's
  menu.
- **What you're writing** stays where you wrote it while Dens is open: go
  to another channel or DM and come back to your text, reply, files and poll
  as you left them, and a pencil in the list marks each place holding some.
  Reloading the page or closing Dens empties them all: nothing unsent is
  written to your device.
- **Polls** can be anonymous to everyone in the den, its owner included; the
  den itself still knows, since it counts each vote once. With **After
  voting**, each person sees the totals once they vote, and their vote is
  then final.
- **Reactions**: hover over one, or hold it on a phone, to see its emoji
  large and who reacted; holding the click keeps the list open to scroll. In
  a DM they're sealed like its messages: the den sees that yours changed, not
  what they are.
- **Spoilers**: choose **Spoiler** on a photo or video before you send it, or
  write `||text||`.
- **Events**, at the top of a den's channel list: choose **Interested** and
  Dens tells you as one starts, on your phone too. Be in a voice-channel
  event's call for a minute and you earn its badge, which shows on your
  profile; hide any badge with its eye on your profile. Nobody sees who's
  interested, only how many.
- **Collections** gather messages without copying them: use the bookmark icon on
  any message (or **Save to collection** in its **⋯** menu) to save it into a
  shared collection for that text channel or into your own personal collections
  across the den (including messages from DMs and Notes). Open a channel's
  shared collections from the bookmark button in its header, your personal
  collections from **Collections** at the top of your direct messages, where
  every den's are listed under its name, or either from **Ctrl+K**. A new
  personal collection asks which den keeps it when you're in more than one.
  It can hold messages from your other dens too: when you save a message, your
  personal collections in your other dens are listed under each den's name,
  for each den that's connected and up to date. A message saved from another
  den shows as you scroll to it, and says so when that den is offline, the
  message is gone, or this device isn't in that den; only **Remove** takes it
  out. Update your other devices before you save across dens: one on an older
  Dens doesn't show these messages, and deleting the collection there deletes
  them with it.
  Staff manage shared collections and choose whether everyone or staff only can
  add to them. Personal collections are private to you on the den, though the
  den stores their names and which message IDs you saved (DM and Notes text
  stays encrypted). For a message from another den, it stores which den,
  channel and message it is, never what it says.
- **Your profile** is per den. A crown marks the den's owner, a shield a
  moderator, in the member list and on profiles; to see them beside names in
  messages and calls too, turn on **Staff marks** under **Settings** →
  **Appearance** → **Messages**. Photos you send lose their location and
  camera details before they leave your computer.
- **Name style**, in your profile: a font, a color or a gradient for your
  name, which everyone in the den sees. A color may show lighter or darker
  on someone else's theme, so it stays readable there. To see names plain,
  or in their colors alone, set **Settings** → **Appearance** → **Messages**
  → **Name styles**.
- **Status**, in **Edit profile**: a line under your name, which everyone
  in the den sees until you empty it or the time you picked under **Clear
  after** passes.
- **Appearance** takes the whole window: the themes at the left, the one you
  chose in the middle, with **Messages** and **Calls** beside it, and a small
  den at the right that shows each change as you make it. Choosing a theme
  only shows it there; **Use** puts it on.
- **Compact messages**, a line each, is under **Settings** → **Appearance**
  → **Messages**. On a computer, the sizes of photos and videos, YouTube
  players and Steam cards are there too, nine widths from 320 to 1,280
  pixels, with **Steam card picture**, which puts a game's picture above its
  details or, from **Medium** up, beside them.
- **Animations**, under **Settings** → **Appearance** → **Messages**:
  animated pictures, emoji and GIFs in messages play always, or only while
  your pointer is over them.
- **Themes**: **Settings** → **Appearance** has a few dozen. **Customize**
  copies one into your own, and **New theme** copies the one you're wearing:
  then change its colors, corners and border, and give its buttons a raised
  look or a grain. Changes wait for
  **Save**. **Copy code** turns yours into a block of text to send someone,
  who adds it with **Paste a code**. A theme from
  [daisyUI's theme generator](https://daisyui.com/theme-generator/) pastes in
  the same way: copy its CSS there. Your themes stay in the browser you made
  them in.
- **Link previews**: YouTube videos play where they're linked, and Steam
  games show as cards, with screenshots, trailers on click, the price,
  reviews and who's playing. A browser opening Dens for the first time asks
  whether to show them; the Android app starts with them on. **Settings** →
  **Chat** changes it for each.
  YouTube and Steam see your IP address as each one loads. **Play one video
  or sound at a time**, there too, pauses the rest as one starts, the videos
  and sounds people upload among them; off until you turn it on.
- **Staff** make channels and groups from the **+** beside the den's name,
  from the den's name itself, or with a right click on the channel list, and
  move a channel from its **⋯** or by dragging it. Under **Manage** → **Roles**,
  staff can create custom roles to limit which members see specific channels
  (staff always see every channel); deleting a role turns any channel that
  relied on it alone staff-only rather than opening it to everyone.
- **Emoji**, under **Manage** → **Emoji**, are staff's to add: a picture,
  an animation, or a short video, which becomes an animation. An MP4, MOV or
  MKV works, a WebM doesn't, and the video lasts 10 seconds at most: about 4
  at 1080p, more at lower resolutions. An animation too large for the den is
  made smaller until it fits, and if it can't, Dens says what it came to and
  what the den takes.
- **A sound** for the soundboard opens in an editor before staff add it:
  drag across its waveform, or type where a part starts and ends, then
  **Keep** it, **Cut** it, **Mute** it or set its **Volume**. **Play** hears
  it and **Undo** steps back. A file of up to ten minutes opens, and **Add**
  works once what's left is no longer than the den allows. Every sound is
  still made about as loud as the rest, so a part's volume is against the
  rest of its sound.
- **Chat background** puts a picture of yours behind your messages, as dim
  as you set it, and **Hover** sets how much of it a message under your
  pointer covers. Your Dens keeps it, so each browser you open Dens in shows
  it, and nobody else sees it.
- **After an update**, Dens shows what it brought, once in each browser.
  **What's new**, in **Settings** → **System**, holds every release's notes,
  and the [changelog](../../changelog/) has them too.

### Blocking someone {#blocking}

Click their name, then **⋯** → **Block…**, or use the menu beside them in a
call. Blocking is yours alone, and works on anyone, the den's owner too:

- They're gone from your member list. In a channel, a line such as "2 hidden
  messages" stands for theirs, and **Show** brings them back until you leave
  the channel.
- Their DM leaves your list, and nothing of theirs notifies you.
- In a call you see them, marked, and don't hear them.
- If you [linked their accounts](#linking-accounts), they're blocked in every
  den you linked them in.

**What it doesn't do.** They still read what you post in channels, hear you in
calls and can send you DMs, which wait unseen. Someone who joins again under a
new account isn't blocked.

**Who can tell.** Neither they nor the den is told. Whoever runs the den could
guess, though: you never read the DMs they send, or open their photos.

Your other devices follow within the hour, while they're connected. To unblock
someone, open their profile, or **Settings** → **Blocked** on the den's page.
What they sent meanwhile comes back.

## Writing messages

The **+** in the message box attaches files, up to ten, lets others edit,
and in a channel makes a poll; its **Formatting help** lists the formatting
and the keys. What's different:

- **Links** show as you paste them, with no way to give one a label. Dens
  takes their tracking out as you send, and writes YouTube, Reddit, X and
  Amazon links in a short form.
- **Links to messages**: **Copy message link**, in a message's **⋯**,
  copies one. Pasted anywhere in Dens, it shows the channel the message is
  in, and opens it for anyone who can see it.
- **Links to channels**: `#` and a letter or two offers the den's channels;
  pick one and its link goes in. It shows as the channel's name and opens
  it for anyone who can see it, and still works after the channel is
  renamed. **Copy link**, in a channel's **⋯**, copies one too.
- **Mentions**: `@` and a username tells someone, if they can see the
  channel; inside code or a link it's only text. Staff write `@everyone` to
  tell everyone who can see the channel, which anyone turns off under
  **Settings** → **Notifications**, or by setting the channel to **Nothing**.
- **Boxes to tick**: a line that starts with `[ ]` or `[x]` is a box that
  anyone who may edit the message can tick, two people at once included.
- **Let others edit** names up to 20 people who can see the channel to edit
  your message with you, but not delete it. Change who from the message's
  **⋯**.
- **Forward**, in a message's **⋯**, sends its text and files to a channel,
  DM or your notes, in this den or another you're in, and its mentions count
  where it goes. A forward from a text channel links back to its channel and
  message by ID alone (sealed inside a DM or notes) so members who can see it
  can jump there, while forwards from a DM or notes carry no link and nobody
  sees the original author or den address. Its files count toward your space
  there; nobody edits a forward, and polls don't forward.
- **Photos and videos** go as smaller copies unless you choose otherwise:
  each one's chip in the message box has **Send full size**, where the den
  takes it, and **Compare**, which shows the two side by side.
- **On a phone**, opening a chat leaves the keyboard down until you tap the
  message box; **Reply** brings it up.
- **Sharing from another app**, on Android: share to Dens as you would to
  any app, and Dens asks where it goes, a channel, a DM or your notes. The
  text and files wait in that place's message box until you press **Send**.
- A message holds up to 4,000 characters, and one taller than about 16 lines
  shows folded until it's opened.

## Notifications

Nothing notifies you until you turn it on: in **Settings**, under
**Notifications**, turn on **Direct messages**, **Mentions**, or
both. A channel's **Notifications**, in its **⋯** or from the bell at its
top, sets it to **All messages**, which notifies you of every message there,
even with Mentions off; **Mentions**; or **Nothing**. The bell beside a den's
name mutes the den, and the bell at the top of a DM mutes just that one. A
notification shows the start of the message to anyone who can see your
screen; turn off **Show the message** and it says only who sent one.

**Do not disturb**, from the moon beside the cog, holds every notification
and its sound for an hour, until 8:00, or until you turn it off. Unread marks
still show, and what came in meanwhile doesn't notify you afterwards. It's
set for this computer: your phone notifies as it's set.

{{% details title="Where they show" closed="true" %}}

- **A Dens tab, anywhere in your browser.** Turning one on asks the browser to
  let Dens show notifications; say yes. If you said no, allow notifications
  for `localhost` in the browser's site settings.
- **No Dens tab open.** Dens's helper, which starts when you sign in, shows
  them as your desktop's own, and clicking one opens Dens.
- **Android.** The app shows them while it isn't open on that channel. If you
  didn't allow notifications when Android asked, allow them for Dens in
  Android's settings, under Apps.

Reading a channel on any of your devices clears its notification everywhere.
The settings live in Dens on your computer, so every browser you use shares
them. Moderators and the owner can write `@everyone`; turn off **@everyone**
under **Mentions** if that's too much. Each sound is under **Sounds** there,
to turn off, turn down, or replace with a file of your own.

{{% /details %}}

## Leaving

On the den's page, open **Settings** from the cog beside your name, and choose
**Leave den** at the bottom of its sections, or in its tile's menu. The den's
owner can't leave it. You're signed out on every device, and your messages
stay. You can come back with a new invite, as
yourself: join with your old username and den password, and your history comes
back with you. Your notes don't.

If Dens can't reach the den, because its server is gone for good, say,
**Leave den** offers **Remove from this device** instead: it deletes your
keys for the den on this computer, and the messages and files it kept. If the
den comes back, sign in again from **Add a den**.

## Sending logs

When something goes wrong, such as a call that keeps dropping, Dens's logs say
what it did and when. In **Settings**, under **System**, set **Log level** to
**debug**, let it happen again, then **Download the newest logs** there and
send the file. Set the level back to **warn** after: at debug the logs grow
faster.

The logs hold no messages, keys, passwords or network addresses. They name
your dens, and channels and members by number, and they're plain text, so you
can read them before you send them. For a call that drops, the den's logs
help too: its owner gets them the same way, or on a server with
[`dens logs`](../hosting/#from-the-command-line).
