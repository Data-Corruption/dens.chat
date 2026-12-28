# Den protocol: sign-in, devices and Relay

Joining, invites, sessions, the password and recovery codes, a member's devices, linking and approving new ones and signing one in to the member's other dens, and Relay's boxes between a member's own devices. The conventions, versions, errors, keys, objects and rate limits every part follows are in [protocol.md](../protocol.md).

## Authentication

Every sign-in starts with a challenge, in which the den proves its identity key and hands out a nonce:

```
POST /api/auth/challenge
{"client_nonce": "<32 bytes>"}

200 {"nonce": "<32 bytes>", "den_key": "<Ed25519 public key>", "den_sig": "<64 bytes>", "url": "https://den.example.com"}
```

- `den_sig = Sign(den_key, "dens-den-v1" ‖ client_nonce ‖ nonce ‖ url)`, where `url` is the den's public URL in UTF-8. It comes last, so it needs no length.
- Before sending anything else, the client checks `SHA-256(den_key) == den_id`, the signature, and that `url` is the address it sent the challenge to. Addresses compare after normalizing: lowercase host, no trailing slash. A client signing in by address, with no invite to pin `den_id`, takes the key the den proves (see [Password and recovery](#password-and-recovery)).
- `nonce` is valid for 60 seconds and one use. The den holds outstanding nonces in memory, with a bounded count.

**Following a move.** A signed `url` other than the address the client reached means the den has moved, or that a server at another address is passing the den's answers along. Either way the client sends nothing more there. It runs the challenge again at `url`, and goes on only if the den proves the same key there and signs that same address. It keeps the new address from then on, and follows one move per challenge: a den whose new address signs yet another is refused.

- A server can pass a den's challenge answer through, but can't change the address signed into it, so a proof, verifier or token never goes to an address the den didn't sign.
- A client that reaches the den its own install hosts over loopback skips the address check: that den signs its public address, and nothing sits between the two.
- A connected client that gets `den.updated` with a new `url` runs the challenge there at once, and moves if the den proves itself there, so its token stops going to the old address. If the new address doesn't answer yet, the client stays where it is until its next challenge sends it on. Either way it keeps, and shows, a new address only once the den has proven itself there.
- A den chooses the addresses its members' clients ask, so a hostile one could turn them into a crowd asking someone else's server, or their own computers' services. A client checks a new address for a den at most once a minute, and refuses a move from an `https` address to a plain `http` one, or from an address elsewhere to one on its own computer. A move it refuses or puts off leaves the den offline at its old address, saying why.
- The den never answers with a redirect, and a client follows none.
- A den that moved keeps answering members at its old address only while the owner keeps that address pointing at it. A member whose install was away longer enters the new address by hand, where the same checks apply.

Requests that use a nonce prove the device key with:

```
proof = Sign(device_key, "dens-auth-v1" ‖ den_id ‖ key_id ‖ nonce)
```

The context string and `den_id` keep a proof from being replayed at another den, and the single-use nonce keeps it from being replayed at this one.

### Join

```
POST /api/join/preview
{"invite": "<code>"}
200 {"den": {"id", "name"}}

POST /api/join
{"invite": "<code>", "username": "alice", "display_name": "Alice",
 "verifier": "<32 bytes>", "public_key": "<32 bytes>", "device_label": "Pearl (Windows)",
 "nonce": "<32 bytes>", "proof": "<64 bytes>", "seal_check": "<32 bytes>"}
201 {"member": {…}, "token": "<32 bytes>", "expires_at": 1759000000000,
     "recovery_codes": ["ABCD-EFGH-…", …]}
```

- The client runs the challenge before preview, so a member never sees a name from a den that failed its identity check.
- The invite is consumed only by a successful join.
- `seal_check` identifies the DM seal the joining client holds (see [Private DMs](e2ee.md#private-dms)). A former member who comes back with another seal starts over (see [Starting over](e2ee.md#starting-over)).
- **Owner bootstrap:** creating a den also creates a one-use owner invite, which the owner's own client redeems over loopback. The den makes the first member to redeem it the owner. There is no second path for creating the owner account. If that first join fails, the page can have the install issue a fresh owner invite, but only while the den has no owner. The den's machine also makes one for a den that has an owner, with the local password (see [Invites](#invites)).

### Invites

```
POST   /api/invites          {"expires_in": 86400, "max_uses": 1}   201 {"id", "code", "created_by", "created_at", "expires_at", "max_uses", "uses"}
GET    /api/invites                                                 200 {"invites": [… without code …]}
DELETE /api/invites/{id}                                            204
```

- The client builds the invite string from `den.id`, `code` and `den.url`, and shows it once. The den stores only `SHA-256(code)`, so a code can't be shown again, only revoked.
- `expires_in` is at most 30 days, and a day when left out. `max_uses` is 1 to 100 and defaults to 1.
- Moderators and the owner create, list and revoke invites. The list names who made each (`created_by`).
- An owner invite has the owner role, and only the den's own machine makes one: as the den is created, from the page or with `dens den create`, and with `dens den owner-invite`, which refuses while hosting is off. It lasts an hour and is used once, and doesn't appear in the list. Redeeming it makes the joiner the owner and the owner before them a moderator: the joiner reaches everyone as `member.joined`, as any joiner does, and the owner before them as `member.updated`.

### Sessions

```
POST /api/auth/login
{"key_id": "<32 bytes>", "nonce": "<32 bytes>", "proof": "<64 bytes>"}
200 {"token": "<32 bytes>", "expires_at": …}
```

- The token goes in `Authorization: Bearer <token>` on every other request and on the WebSocket upgrade. The den stores `SHA-256(token)`.
- A token lasts one hour. The client renews it on the open WebSocket (see below), so there are no refresh tokens.
- `POST /api/auth/logout` ends the session. Revoking a key, or banning or kicking a member, ends its sessions and closes their sockets.

### Password and recovery

A member signs in on a device new to the den with their den password, or with a recovery code if they forgot it. Both start with a challenge, and prove the new device's key over its nonce, as join does.

```
POST /api/auth/password
{"username": "alice", "verifier": "<32 bytes>", "public_key": "<32 bytes>", "device_label": "Pearl (Windows)",
 "nonce": "<32 bytes>", "proof": "<64 bytes>", "offer": {…}}
202 {"pending_token": "<32 bytes>", "expires_at": …}

POST /api/auth/recover
{"username", "recovery_code": "K7QM-2XRD-9HVT-LC4P", "new_verifier", "public_key", "device_label", "nonce", "proof"}
200 {"token": "<32 bytes>", "expires_at": …, "den": {…}, "member": {…}, "recovery_codes_left": 9, "signed_out": 1,
     "seal_check": "<32 bytes>"}
```

- A password alone doesn't add a device: the sign-in waits for one of the member's other devices to approve it, and `offer` starts the exchange the two run (see [Approving new devices](#approving-new-devices)). A member with no other device, a key registered at `POST /api/me/devices` that never signed in counting as none, gets `403 no_other_device`, and signs in with a recovery code instead.
- Recovery needs no approval. It registers the new key under its label and starts its session, as an approved sign-in does, and the den tells the member's other sessions with `device.added {device}`, so a sign-in the member didn't make shows on the devices they have.
- `seal_check` identifies the member's DM seal, which a device signed in with a recovery code doesn't have: the member types the one they saved, which the client checks against it, or starts over.
- Recovery spends the code and makes `new_verifier` the password, so the old one stops working. The den takes a code in any case, with or without its dashes.
- A new password, set by recovery or by a change, signs out every other device of the member, since anyone who had the old password may have signed one in with it. The den deletes their keys and sessions and closes their sockets with 4003 `password changed`, and `signed_out` says how many there were. It also cancels the member's sign-ins waiting for approval.
- Only a member in the den now signs in this way. One who left or was removed comes back with an invite; a banned one can't.
- Every failure is the same `401 unauthorized`: an unknown username, a wrong password or code, or a member who left.
- The client lowercases the username before deriving the verifier, as at join, so the member can type it in any case.

Signed in, a member changes their password or replaces their recovery codes:

```
POST /api/me/password
{"verifier": "<32 bytes>", "new_verifier": "<32 bytes>"}  or  {"recovery_code", "new_verifier"}
200 {"recovery_codes_left": 9, "signed_out": 1}

POST /api/me/recovery-codes
{"verifier": "<32 bytes>"}
200 {"recovery_codes": ["ABCD-EFGH-…", …]}
```

- A password change takes the current password's verifier or a recovery code, which it spends, but not both. The device making it stays signed in, and every other one is signed out.
- New codes take the password, so a stolen session can't make codes to keep the account with. They replace every old code, and the client shows them once.
- A wrong password or code gets `403 wrong_password`. It counts against the username's guesses like a sign-in (see [Rate limits](../protocol.md#rate-limits)).

### Devices

```
GET    /api/me/devices                     200 {"devices": [device, …], "recovery_codes_left": 9}
POST   /api/me/devices                     {"public_key", "device_label", "seal_check", "nonce", "proof"}   201 device
PATCH  /api/me/devices/{key_id}            {"label"}   200 device
DELETE /api/me/devices/{key_id}            204
DELETE /api/me/devices/{key_id}?unused=1   204

device = {"key_id", "label", "created_at", "last_seen_at", "current"?}
```

- `label` is the `device_label` the device signed in with, or the last it gave, cleaned as a display name is, up to 64 characters. `last_seen_at` is the key's last sign-in or renewal of its session, never earlier than `created_at`, or one less than `created_at` for a key vouched for that hasn't signed in. `current` marks the device making the request.
- `POST` vouches for another device key of the member's, where the den's info says `vouch`: one of their devices registers the new device's `public_key` under its `device_label`, with no password, as the carry does (see [Signing in once](#signing-in-once)). `seal_check` is the check of the DM seal the calling device handed the new one, `nonce` a challenge's, and `proof` the calling session's own device key's signature, `Sign(device_key, "dens-vouch-v1" ‖ den_id ‖ key_id ‖ nonce ‖ public_key)`, where `key_id` is the calling device's, so a session's token alone registers nothing. In one write the den checks that the calling device is still the member's, or answers `403 key_revoked`, and that `seal_check` is the member's now, or answers `409 seal_changed`, and refuses a key already registered with `409 key_exists` and a member with 32 devices with `403 forbidden`. A nonce unknown or spent gets `401 bad_nonce`, and a proof that doesn't verify `401 bad_signature`. The key gets no session until it signs in. It reaches the member's sessions as `device.added {device}`, and counts in the member's writes.
- `?unused=1`, or any value but an empty one, revokes the key only where it never signed in, and one that has gets `409 key_exists`: a device takes back a key it vouched for so, where nobody came to use it.
- `PATCH` changes the label of the device making the request, which a client sends as it connects and as it's renamed, where the den's info says `device_names`. Another of the member's keys gets `403 forbidden`, and one that isn't theirs `404 not_found`. A changed label reaches the member's sessions as `device.updated {"key_id", "label"}`; an unchanged one tells nobody. It's within the member's writes.
- Revoking a key ends its sessions and closes its sockets at once, with 4003 `key revoked`. Revoking the current device signs it out. A key that isn't the member's gets `404 not_found`.
- The member's own sessions get `device.removed {"key_id"}`, for a revoked key and for each one a new password, or starting over, signs out. `device.added`, `device.updated` and `device.removed` are durable, `device.connected` isn't (see [Approving new devices](#approving-new-devices)), and none goes to anybody else.

## Linking a device

Where the den's info says `device_links`, one of the member's devices opens a link, whose code signs one new device in with no password and no digits (see the design's [Linking a device by one code](../design/auth.md#linking-a-device-by-one-code)). `S` is the code's secret, 10 random bytes, which no den is sent:

- the ticket is `HKDF-SHA-256(S, salt = den_id, info = "dens-link-ticket-v1")`, 32 bytes;
- the link key is `HKDF-SHA-256(exchange key ‖ S, info = "dens-link-v1")`, 32 bytes, from the exchange of [Approving new devices](#approving-new-devices) with `ctx = "dens-exchange-link-v1" ‖ den_id ‖ key_id`;
- the confirmation is `HMAC-SHA-256(k, label)`, with `k = HKDF-SHA-256(link key, info = "dens-link-confirm-v1")`.

```
POST   /api/me/device-link                 {"ticket_hash", "nonce", "proof"}   200 {"expires_at"}
GET    /api/me/device-link?after=<version>                                     200 {"version", "status", "request"?}
DELETE /api/me/device-link?ticket_hash=<hash>                                  204

POST /api/auth/link   {"ticket", "public_key", "device_label", "nonce", "proof", "offer"}   202 {"pending_token", "expires_at", "username", "den_name"}
```

1. The device that's in opens the link with `ticket_hash = SHA-256(ticket)` and `proof = Sign(device key, "dens-link-open-v1" ‖ den_id ‖ key_id ‖ nonce ‖ ticket_hash)`, over a challenge's nonce. The link lasts 3 minutes unspent. Opening one ends the device's last, and what that started; `DELETE` ends it too, only the one of that `ticket_hash` where it's given.
2. The new device signs in with the ticket and the offer, its proof as in a password sign-in. The ticket is spent at once. One unknown, spent or lapsed gets `401 unauthorized`.
3. The device that opened the link asks after it, answered once `version` passes `after`, or after 20 seconds. `request` is the `device_request`, with `confirm` once revealed. It answers, approves and refuses by its `id`, as below, and it alone may: the request goes to no other session, by event or in `ready`, and gets no `device.request_ended`.
4. The new device's reveal carries `{"reveal", "confirm"}`, the confirmation over the label it signed in with. The opening device asks its member only once `confirm` checks.
5. `handover` is sealed under the link key in the exchange key's place, as is the carry key derived.

- As the den approves, the opening device must still be the member's and their seal check the one at the opening. A new password, starting over, the member leaving, or the opening device signed out ends a link and what it started.
- A link's request counts among the den's 1,000 waiting, and lasts 10 minutes. `ticket`s are rate limited with password sign-ins, per IP.
- The released forms are in `internal/denproto/testdata/link.json`.

## Approving new devices

A password sign-in on a new device waits for one of the member's other devices to approve it. The two run an exchange of one-time keys through the den, and the member types each device's digits into the other. The approving device then hands over the member's DM seal, sealed with the exchange's key, from which the new device makes the member's identity.

The exchange has three messages, each sent when its device is online:

1. **Offer**, from the new device: `{"ek", "commit"}`, a fresh ML-KEM-768 encapsulation key, and `commit = SHA-256("dens-exchange-commit-v1" ‖ len(ctx) ‖ ctx ‖ x ‖ nonce)` over a fresh X25519 public key `x` and 32 random bytes.
2. **Answer**, from the approving device: `{"x", "nonce", "ct"}`, its own fresh X25519 key and 32 random bytes, and a ciphertext encapsulated to `ek`.
3. **Reveal**, from the new device: `{"x", "nonce"}`, which must open `commit`.

Both sides hash the whole exchange, `transcript = SHA-256(len(ctx) ‖ ctx ‖ ek ‖ commit ‖ answer's x ‖ answer's nonce ‖ ct ‖ reveal's x ‖ reveal's nonce)`, and derive from `secret = X25519 shared secret ‖ ML-KEM shared secret` the exchange's key, `HKDF-SHA-256(secret, salt = transcript, info = "dens-exchange-key-v1")`, 32 bytes, and its check code, 16 bytes with `info = "dens-exchange-check-v1"`, read as two big-endian 64-bit numbers, each modulo 10^16, and written as 32 digits. Everything that feeds the code is fixed before its sender sees the other side's part, so a den in the middle, running one exchange with each device, gets one guess at 32 digits.

```
POST /api/auth/password                  {…, "offer"}             202 {"pending_token", "expires_at"}
GET  /api/auth/pending?after=<version>   Bearer <pending token>   200 {"version", "status", "answer"?, "session"?, "handover"?}
POST /api/auth/pending/reveal            Bearer <pending token>   {"reveal"}   204

POST /api/me/device-requests/{id}/answer    {"answer"}     200 device_request
POST /api/me/device-requests/{id}/approve   {"handover"}   204
POST /api/me/device-requests/{id}/refuse                   204

device_request = {"id", "key_id", "label", "requested_at", "expires_at", "offer", "answer"?, "answered_by"?, "reveal"?}
```

1. The new device starts the exchange with `ctx = "dens-exchange-device-v1" ‖ den_id ‖ len(username) ‖ username ‖ key_id`, its own key ID, and sends the offer with its sign-in. The den checks the password and holds the request for 10 minutes, in memory only; a member may have 3 waiting, and the den 1,000 in all.
2. The member's sessions get `device.request {device_request}`, and `ready` lists the waiting ones as `device_requests`. The device the member approves from answers, and becomes `answered_by`, which alone may approve.
3. The new device asks after its sign-in with the pending token, which is no session token. The den answers once `version` passes `after`, or after 20 seconds with nothing new. `status` is `waiting`, `answered` (with the answer, to which the new device reveals), `approved`, `refused` or `cancelled`. An unknown or lapsed token gets `401 unauthorized`.
4. Each device shows its half of the check code, the new device, as the starter, the first 16 digits, and the member types each into the other.
5. The approving device, once its member typed the new device's digits, sends `handover`: the seal, sealed with XChaCha20-Poly1305 under `HKDF-SHA-256(exchange key, info = "dens-seal-handover-v1")` and bound to `ctx`, 72 bytes. The den registers the new device, starts its session, tells the member's sessions with `device.added`, and answers the new device with `approved`, `session` (as a recovery returns it) and `handover`.
6. The new device opens the handover only once its member typed the approving device's digits, and keeps the seal only if it matches the session's `seal_check`.
7. As the new device's first socket opens, while its request lasts, the member's sessions get `device.connected {"key_id"}`, unnumbered and kept for no replay, on which the approving device stops showing its digits. A den older than v1.14.0 sends none, and the approving device's member closes them.

- Refusing, from any of the member's devices, keeps the device out. A new password, starting over, or the member leaving cancels what's waiting. Each way, the member's sessions get `device.request_ended {"id", "outcome": "approved" | "refused" | "cancelled"}`. A request that lapses just goes.
- The den enforces approval, but a DM's privacy doesn't rest on it: a device the den lets in on its own has no seal, so it opens no DM, and the identity it publishes isn't the member's, which others see as a change, and in a comparison of codes.

## Signing in once

A device the member just approved at one den is signed in to their other dens by the device that approved it (see the design's [Signing in once](../design/auth.md#signing-in-once)). The two pass boxes through the den of the approval as `relay.signal` frames (see [Relay](#relay)), and the approving device registers the new device's key at each other den with `POST /api/me/devices` (see [Devices](#devices)). Neither den sees more of it than the boxes it passes or the key it's asked to register.

- **The carry key** is `HKDF-SHA-256(exchange key, info = "dens-carry-v1")`, 32 bytes, from the key of the exchange that approved the new device (see [Approving new devices](#approving-new-devices)), or a link's key in its place; an exchange key of all zeros makes none. The approving device keeps it once the den accepts its `approve`, and the new device once it's signed in. Each keeps it until the request's `expires_at` or ten minutes by its own clock, whichever comes first, counted on the approving device from its approval and on the new device from when it asked to sign in.
- **A box** is a `relay.signal` box sealed as Relay's is, under the carry key, and bound to `"dens-carry-box-v1"` ‖ den ID ‖ the new device's key ID there ‖ one byte, 1 toward the new device and 0 from it. The new device sends its boxes with no `to`, and the approving device sends each `to` the new device. A device holding a carry key tries it on a box from that carry's new device, or to it, before Relay's key.
- **The note** is JSON, `{"t", …}`, holding by its kind:

| `t` | From | Holds |
| --- | --- | --- |
| `hello` | The new device | `label`, its own; `in`, the first 6 bytes of the ID of each den it's in, at most 60 |
| `key` | The new device | `den`; `key`, its public key for that den; `label` |
| `bring` | The approving device | `den`, its place `i` of `n`, at most 100, in the list, `url` and `name`; the member there, `member`, `username`, `display_name` and `role`, as the approving device has them; and `seal`, their DM seal there, 32 bytes |
| `left` | The approving device | `den`, `i`, `n`, `url`, `name` and `username`, and `why`: `offline`, `signed_out`, `no_key`, `waiting` (Start over everywhere unfinished there), `old` (no `vouch`), or `failed` (offered, and not brought) |
| `end` | The approving device | Nothing: the member declined, or there's no den to offer |

A reader drops a box of a kind it doesn't know, ignores a field it doesn't, and takes a `why` it has no words for, up to 32 lowercase letters and underscores, as a den left. The released forms are in `internal/denproto/testdata/carry.json`.

- **Ask and answer.** The new device repeats `hello` until it holds the whole list or an `end`, and a den's `key`, at a gap that grows to half a minute, until it signs in there, a `left` comes for that den, or its window ends. The approving device sends only in answer: to a `hello`, once the member started the carry, as Allow on a link does, the list, a box a den, 700 ms apart; `end` where they declined, or where it holds no den but those the new device is in; and nothing while they haven't answered. To a `key` it registers the key, or sends `left` for a den it doesn't bring or gave up on. A `left` is final for its den on both. Every box counts toward Relay's limit.
- **The new device signs in** with `POST /api/auth/login` and its new key, the den's ID pinned at each challenge, until it's let in: the key answers `401 unauthorized` until the den has registered it.
- **At the window's end** the approving device revokes each key it vouched for with `DELETE /api/me/devices/{key_id}?unused=1`, asking a den that doesn't answer three times, twenty seconds apart.

## Relay

A member's installs link across their network, and the den only passes boxes between them (see the design's [Relay](../design/helper.md#relay)).

```json
[{"t": "relay.signal", "d": {"to": "<key id>", "box": "<1,024 bytes>"}}]
{"t": "relay.signal", "d": {"from": "<key id>", "to": "<key id>", "box": "<1,024 bytes>"}}
```

- A client's `relay.signal` goes to the member's other devices, or with `to` to the device with that key ID alone, as an ephemeral `relay.signal` on their sockets, with `from` the key ID of the device it came from and `to` as it was. It never goes back to the sender's device, nor to another member's, and the den keeps nothing of it: a device that comes back gets none it missed.
- The den checks its shape alone: a box of 1,024 bytes, and `to` a key ID or nothing. One that isn't, or past the limit, goes nowhere.
- The box is XChaCha20-Poly1305 under `HKDF-SHA-256(seal, salt = den_id, info = "dens-relay-v1")`, 32 bytes, its nonce first: the note's length in two bytes, the note, and zeros to the box's size, bound to `"dens-relay-box-v1"` ‖ den ID ‖ the member's ID, 8 bytes ‖ `from` ‖ `to`. What the note says is the installs' own. A client closes its connection on a `relay.signal` of the wrong shape, as the den breaking the protocol, and drops one that opens neither under Relay's key nor under a carry's (see [Signing in once](#signing-in-once)).
- A den that passes boxes says `"relay": true` in its info; a client sends them only to one that does.
- `relay.signal` has a limit of its own, 30 in 10 seconds a member, for all their devices together (see [Rate limits](../protocol.md#rate-limits)). Additive: no version bump.
