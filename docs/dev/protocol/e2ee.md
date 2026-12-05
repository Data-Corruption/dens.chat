# Den protocol: end-to-end encryption

Private DMs, identities, DM keys, the member's record, the link, notes to self, and group DMs on an older den. The conventions, versions, errors, keys, objects and rate limits every part follows are in [protocol.md](../protocol.md).

## Private DMs

A DM's messages and files are end-to-end encrypted: its members' clients seal them with the DM's key before they reach the den, and open them after. A DM's key is sealed to its members' identities, and signed by its maker's; the den keeps each member's identity, relays the keys and keeps each member's record, and never holds anything that opens them. The cryptography is in `internal/denproto/e2e.go` and `identity.go`, which both sides share.

In this section, `len(x)` is x's length as an 8-byte big-endian number, and IDs join as 8-byte big-endian numbers too.

### Identities

```
identity = {"kem": "<1,216 bytes>", "sig": "<32 bytes>"}

PUT /api/me/identity                    identity   200 member
GET /api/identities?members=<id>,<id>…             200 {"identities": [{"member_id", "kem", "sig"}, …]}
```

- A member's client publishes their identity (see [Identity and keys](../protocol.md#identity-and-keys)) as it signs in, where the member's record has no `identity` or another; a client without the seal publishes nothing. The den checks the keys are of their kinds. A change reaches everyone as `member.updated`, and a client that kept the list of members gets it with its next `ready`.
- Any member fetches identities, up to 50 at once, as a client needs them; members without one are left out.
- Leaving the den takes the member's identity, and starting over does too (see [Starting over](#starting-over)).
- A client keeps the identity the den gives for each member the first time it needs it, and checks each it meets after against what it kept; trusting the den is the client's, as is noticing a change.

### DM keys

```
signed_key = {"id", "channel_id", "made_by", "made_at", "kid", "commit", "members": [{"member_id", "identity"}, …],
              "maker": {"kem_hash", "sig"}, "signature", "copy"?, "retired_at"?, "retired_by"?, "retired"?: "started_over" | "restarted"}

GET  /api/dms/{id}/signed-keys                                                            200 {"keys": [signed_key, …]}
POST /api/dms/{id}/signed-keys  {"kid", "commit", "members", "signature", "copies": [{"member_id", "copy"}, …]}  201 signed_key
```

A DM's key is 32 random bytes its maker's client makes as the DM first needs one, with a random 16-byte `kid`:

- `copy` is the key sealed to a member's identity: HPKE base mode with X-Wing, HKDF-SHA-256 and ChaCha20-Poly1305, `info = "dens-key-copy-v1" ‖ den_id ‖ channel ‖ kid ‖ member`, as the encapsulated key ‖ ciphertext, 1,168 bytes.
- `commit = SHA-256("dens-key-commit-v1" ‖ kid ‖ key)`. Anyone can seal a copy to an identity, so a client takes its copy only when it opens to what this commits to.
- `signature` signs `"dens-signed-key-v1" ‖ den_id ‖ channel ‖ kid ‖ commit ‖ made_by ‖ len(members) ‖ (member ‖ identity)…`, with `members` in the order of their IDs, by the maker's identity.
- `maker` is the maker's identity as the den held it when the key was made: `kem_hash`, SHA-256 of its X-Wing key, and `sig`, its Ed25519 key, which hash to the identity `members` names for the maker. A client checks the signature with it, and the identity it names against those it kept for the maker, its own being the member's: for sending, the one kept now; for reading, any it kept, so a key from before an identity changed still opens what it sealed.
- The den takes a key only when `members` are the DM's two, each with the identity they publish now, the signature checks against the maker's, and there's a copy for each. A DM has one live key: a legacy key both members checked stays (see [Legacy DM keys](#legacy-dm-keys)), and so does a signed key naming the identities its members publish now, so a second gets `409 key_exists`, and its client takes the live one; a signed key that names an identity no longer published retires as `restarted`, by the maker of the key that replaced it.
- Each member sees their own copy alone: in `ready`'s `signed_keys`, and as `dm.signed_key {signed_key}` as a key is made or retired. A retired key takes no new messages, and stays so what it sealed still opens.
- Signed keys never come among `dm_keys`, `dm.key` or `GET /api/dms/{id}/keys`, whose copies a client older than v1.9.0 checks to be its own 72 bytes and whose malformed events close its connection.

### Legacy DM keys

```
dm_key = {"id", "channel_id", "started_by", "started_at", "stage": "offered" | "answered" | "revealed",
          "checks"?: [{"member_id", "at"}], "retired_at"?, "retired_by"?, "retired"?: "started_over" | "restarted",
          "sealed"?, "exchange"?: {"offer", "answer"?, "reveal"?, "state"?}}

GET  /api/dms/{id}/keys                                    200 {"keys": [dm_key, …]}
POST /api/dms/{id}/keys   {"offer", "state", "restart"?}   400 invalid_field
```

A legacy key is one Dens older than v1.9.0 made by an exchange of one-time keys between a DM's two members' clients, the one [Approving new devices](auth.md#approving-new-devices) runs, with `ctx = "dens-exchange-dm-v1" ‖ den_id ‖ channel ‖ starter ‖ other`: the starter's offer, the other's answer and the starter's reveal, each side's `state` waiting on the den sealed with its member's seal, bound to `"dens-exchange-state-v1" ‖ den_id ‖ channel ‖ member ‖ commit ‖ side`, where `commit` is the offer's commitment and `side` one byte, 1 for the starter. Its key, `HKDF-SHA-256(secret, salt = transcript, info = "dens-exchange-key-v1")`, opened the DM once each member typed the other's half of its check code, and stored their copy:

- `sealed` is the member's copy of the key: XChaCha20-Poly1305 under `HKDF-SHA-256(seal, salt = den_id, info = "dens-dm-seal-v1")`, bound to `"dens-dm-key-v1" ‖ den_id ‖ channel ‖ key_id ‖ member`, as nonce ‖ ciphertext, 72 bytes. `checks` records who stored theirs.
- A key both members checked stays live, both sending and reading under it, until one of them starts over.
- The den starts no exchange: `POST /api/dms/{id}/keys` gets `400 invalid_field`. An exchange still running as the den updated to v1.9.0 or later, or a key one member alone checked, retired as its migration ran, as `restarted` by whoever started it.
- `ready` carries `dm_keys` without exchanges, and each change reaches the DM's two members as `dm.key {dm_key}`, each with their own copy.

### The member's record

```
GET /api/me/record                            200 {"revision", "sealed"?}
PUT /api/me/record  {"revision", "sealed"}    200 {"revision"}
```

- The record is what the member's clients kept of others' identities, and whom they verified, sealed by each client with their seal: XChaCha20-Poly1305 under `HKDF-SHA-256(seal, salt = den_id, info = "dens-dm-seal-v1")`, bound to `"dens-record-v1" ‖ den_id ‖ member ‖ revision`, over its length as 4 bytes ‖ its JSON ‖ zeros to 16, 64 or 256 KiB, as nonce ‖ ciphertext. What it holds is the clients' own.
- `revision` is 0, with nothing sealed, before the first write. A write names the revision it was merged from, and the den keeps it as the next; one written over another gets `409 edit_conflict`, and the client reads, merges and writes again. The den checks only the sealed size.
- The member's sessions hear of each revision as `record.updated {"revision"}`, so their other clients read it at once.
- Each connected client writes it every hour whether it changed or not, so the den learns nothing from when, or from its size.
- Leaving the den takes the record, and starting over does too, since the old seal sealed it.

### DM messages

```
POST  /api/channels/{id}/messages  {"nonce", "sealed", "key_id", "reply_to"?, "attachments"?, "editors"?}  201 message
PATCH /api/messages/{id}           {"revision", "sealed", "key_id", "editors"?, "unedited"?, "attachments"?}  200 message
```

- `sealed` is `{"text", "files"?, "forwarded"?, "forward_source"?, "reply_ref"?}` as JSON, sealed with XChaCha20-Poly1305 under the DM key and bound to `"dens-dm-message-v1" ‖ den_id ‖ channel ‖ author ‖ len(nonce) ‖ nonce ‖ key_id ‖ revision`, as nonce ‖ ciphertext, at most 64 KiB. `text` stays empty. The sealed text follows a message's rules, and lists at most 10 files.
- `key_id` must name the DM's live key, and one its sender holds a copy of: a signed key's members do, and a legacy key's once they checked it; otherwise `400 invalid_field`.
- A DM's reactions are each member's set, which their client seals as it seals a message (see [Reactions](messages.md#reactions)).
- An edit seals the message again at the next revision, under the DM's live key, which may be newer than the one it was sent with. The den can't compare texts, so `"unedited": true` marks an edit that only ticks a task or changes the editors, and doesn't mark the message edited. A DM's tasks tick this way: `POST /api/messages/{id}/tasks/{n}` refuses a DM's message.
- `forwarded: true` marks a forward, which no client edits or ticks, though its author's takes a file off it, and a client takes the mark and optional `forward_source` (`{"den_id", "channel_id", "message_id"}`, for a forward from a text channel only) from the sealed text alone; `forward_source` requires `forwarded: true` and valid IDs. An older client reads past both fields, and its edit drops them.
- `reply_ref` (`{"author"?, "nonce"?}`) names the message this one replies to, by its author's ID and its nonce, which that message's seal binds; `reply_to` beside the seal is for the den's preview. A client that writes it writes it on every message, empty on one that replies to none, and it's empty or a valid ID with a nonce of 16 bytes, else the message doesn't open. A reader shows a reply's quote only where the den's `reply` carries that author and nonce, and takes a message whose `reply_ref` is empty as no reply, whatever `reply_to` says; with none, as an older client seals, `reply_to` is the den's word. An edit seals it again as it was, and an older client's edit drops it.
- The rest works as in channels: ordering, history, revisions and edit conflicts, deletes, read state, and unread counts, where every message counts for the other member.
- Binding the author, nonce, key and revision keeps the den from passing a sealed text off as another message's, or an old revision as a new one. It doesn't bind the ID the den lists a message under, so a client holds what it does to a message by its ID, an edit, a tick, a forward, a reply or a file's change, to the message it showed (see [Messages and photos](../design/e2ee.md#messages-and-photos)). The den can still hold a message back, or show one twice.

### DM files

```
POST /api/uploads/sealed   (body: the sealed file)   201 {"id", "name": "", "type": "application/octet-stream", "size", "sealed": true}
```

- A DM's file goes up sealed by the sender's client, which first takes an image's metadata out and makes its preview, as the den does for a channel's. Each file gets a random key of its own. The file and its preview are sealed with it as streams, in the format files at rest use, bound to `"dens-dm-file-v1" ‖ den_id ‖ channel ‖ "file"` or `"thumb"`, and go up as two blobs.
- The sender's client strips a DM's video and audio, and makes a video's preview, as a den does for a channel's. For a video the module can't decode, the sender's page draws the preview, and the client seals and uploads it as it does its own.
- The message's sealed text lists each file: `{"id", "key", "name", "type", "size", "width"?, "height"?, "animated"?, "duration_ms"?, "thumb"?: {"id", "width", "height"}, "spoiler"?}`. Its `attachments` name every blob, each file's and its preview's, at most 20. A file sent as a spoiler says so here alone, and a file swapped into its place is one too.
- A DM's edit can change its files as a channel's does: the sealed text lists the files afterward, and `attachments` names every blob, as a send's does. Blobs it leaves out are deleted.
- A sealed file answers byte ranges like any other, and a client opens the chunks a range covers with the file's key, so a DM's video seeks the same way.
- A DM's message takes only sealed uploads, and a channel's none. The den counts a sealed blob against the upload limits, and serves it like any file, with no preview of its own.

### Starting over

```
POST /api/me/seal   {"verifier", "seal_check"}   200 {"signed_out": 1}
```

- A member who has lost their seal and every device that held it, or wants to shut out a stolen device that holds it, starts over with a new seal. It takes the password, so a stolen session can't.
- The live keys of their DMs retire (`"retired": "started_over"`), and their copies of every DM key, and their exchange states, go: nothing opens them any more. What those keys sealed stays unreadable to them, while the other members keep their copies. Their identity and record go too, and their link's proof and copy (see [The link](#the-link)), so others see their identity change as their client publishes the new seal's; each DM gets a new key, sealed to the new identity, with its next message.
- Every other device of theirs is signed out with 4003 `started over`, since it holds the old seal, and their sign-ins waiting for approval are cancelled.
- A former member who joins again with another seal than the one they left with starts over the same way.

## The link

```
link       = {"revision", "linked", "count"?, "proof"?: link_proof, "copy"?}
link_proof = {"key": "<32 bytes>", "link_sig": "<64 bytes>", "id_sig": "<64 bytes>", "maker": {"kem_hash", "sig"}}

GET /api/me/link                                                                                200 link
PUT /api/me/link  {"revision", "linked", "count"?, "key"?, "link_sig"?, "id_sig"?, "copy"?}     200 link
```

A member's row says whether their accounts in other dens show as one person with this one: the public half of their link key (see [Identity and keys](../protocol.md#identity-and-keys)), a proof that the key's holder and the account made it together, and a copy of the key for the member's other clients, which the den can't open. The cryptography is in `internal/denproto/linkkey.go`. Here `member` and `revision` join as 8-byte big-endian numbers.

- `revision` is 0, with `linked` false and nothing else, before the first write. A linked row has `count` and, with a proof, `proof` and `copy`; an off row has none of them.
- `key` is the link key's Ed25519 public key. `link_sig` is the link key's signature over `"dens-link-v1" ‖ den_id ‖ member ‖ identity`, `identity` being the member's identity's hash, and `id_sig` the identity's Ed25519 signature over `"dens-link-id-v1" ‖ den_id ‖ member ‖ key`. `maker` is the identity as the den held it when the proof was written, as a DM key's is (see [DM keys](#dm-keys)). A reader checks that `maker` hashes to the identity it kept for the member, or the den's where it kept none, then `link_sig` with `key` and `id_sig` with `maker.sig`.
- `copy` is the link key's seed ‖ its count as 8 bytes big-endian, sealed with XChaCha20-Poly1305 under `HKDF-SHA-256(seal, salt = den_id, info = "dens-link-copy-v1")`, bound to `"dens-link-copy-v1" ‖ den_id ‖ member ‖ revision`, as nonce ‖ ciphertext, 80 bytes. Its `revision` is the one the row is written at, one above the write's. A client takes a key only from a copy that opens at the row's `revision`, to a seed whose public half is `key`, with a count from 1 to 2^32, and takes the copy's count, not the one in the clear. Of two keys the newer count wins: counts go round a circle of 2^32, one ahead of another by less than half of it being the newer, and at one count or straight across it the higher `key` wins.
- A write is one of three, or `400 invalid_field`: off, `linked` false and nothing more; on, with `count`, `key`, both signatures and `copy`; or on with `count` alone, which clears the proof and the copy and leaves the switch on. `count` is 1 to 2^32.
- A write names the revision it read, and the den keeps it at the next; one over another gets `409 edit_conflict`, as the record's does. A write with a proof needs the member's published identity and both signatures checking against it, with the maker the den holds, which it keeps, never one sent; otherwise `400 invalid_field`. The den checks the copy's size alone, and compares no counts.
- A `key` another account in the den holds gets `409 link_taken`.
- The answer is the row as written. The member's sessions hear of each write as `link.updated {"revision"}`, and nobody else does.
- A row with a proof shows on the member's record as `link`, a `link_proof`, wherever the record goes: `ready`, `member.updated`, the change log's members and `GET /api/members/{id}`. A change to it reaches everyone who sees the member as `member.updated`, and a member who left carries none.
- Starting over clears the proof and the copy at the next revision, keeping the switch and the count; leaving, removal and a ban delete the row.
- A write counts toward the member's other writes. A den with the row says so in its info, `links`, and a client reads and writes none at a den that doesn't. All of it is added, and the protocol's version stays 3.

## Notes to self

```
channel = {"id", "kind": "notes", "members": [member id], "group_id": null, "name": "", "position": 0, "staff_only": false}

POST /api/notes   200 channel
```

A member's notes are a channel of their own in the den, which only they see, at version 3 of the protocol and up. Their clients seal its messages as a DM's, under a key the den never holds.

- `POST /api/notes` answers with the member's notes, making them the first time, which sends `channel.created` to the member; after that it answers with the same channel. A member has one in each den. It counts toward the member's other writes.
- **The key** is `HKDF-SHA-256(seal, salt = den_id, info = "dens-notes-v1")`, 32 bytes, which each client holding the member's seal makes as it needs it and never sends.
- **Messages** go as a DM's (see [DM messages](#dm-messages)), sealed under the notes' key, with `key_id` the notes' channel ID, which the den takes in place of a DM key's and requires, or answers `400 invalid_field`. Their files go as a DM's (see [DM files](#dm-files)), each sealed under a key of its own that the sealed text carries.
- Replies, edits, deletes, ticks as edits, and read state work as in a DM, and sending a note reads the notes up to it; nothing in them counts toward an unread count. The den refuses reactions, polls, other editors, disappearing times and closing (`400 invalid_field`), and a spoiler outside the seal, as in a DM.
- The den's retention deletes notes as any message, and their files count toward the member's upload limits.
- A member who leaves the den, or is removed, takes their notes with them: the den deletes the channel, with its messages and files.
- A member who starts over (see [Starting over](#starting-over)) has a new seal, and so a new key: the notes from before no longer open, and a client shows them as lost, for the member to delete.
- At version 1 or 2 the den sends nothing of notes, in `ready`, events, history or the change log, and `POST /api/notes` answers `404 not_found`, since an older client closes its connection on a channel of a kind it doesn't know.

## Group DMs on an older den

An older den still lists the group DMs its member is in, as channels of kind `group_dm`, with their changes, keys and messages. The den has none, and answers `/api/group-dms` and every path under it, by any method, with `410 not_found`, which an older client, still offering a new group, shows as something gone from the den.

- A client drops a `group_dm` channel unread, in `ready` or an event, and keeps its ID's kind for good, as every channel's (see [Channels and groups](members.md#channels-and-groups)): it sends nothing to that ID, sealed or not, and drops everything naming it, its signed keys, read state, messages, deletes, reactions, typing, channel events and change-log entries. `group.change` is a type it doesn't know, which it ignores.
- So that what an older den sends of its group DMs parses before it's dropped, a client takes a sealed message naming at most 9 `editors` and carrying at most 20 members' sets in `dm_reactions`, and a signed key naming at most 10 `members`.
