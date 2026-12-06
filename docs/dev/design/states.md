# The link's states

Part of [Dens's design](../design.md): what an install and a den each keep of a member's link, every move that changes it, and what holds after each. [The link](e2ee.md#the-link) says what the link is and [Links](security.md#links) what it's held to; accounts and sign-ins are here only as far as the link reads them, and [Keys and sign-in](auth.md) has the rest. A reader's side, which accounts count as one person, is e2ee.md's Reading and no part of this.

`internal/denclient`'s model (`links_model_test.go` and the three files beside it) plays these moves in every order to a small depth and checks each sentence under [What holds](#what-holds) after each. It decides by the client's own functions and copies only what reads, seals and sends; a change to a move or a sentence here is a change there. Two moves it doesn't play in every order: a restore, which one trace sets back by hand, and a den keeping a session it should have ended, which it doesn't play.

## What is kept

An install is one Dens with its vault; a device is an install as a den knows it, by the key it signs in with. The seal is the DM seal ([The DM seal](e2ee.md#the-dm-seal)).

**An install keeps**

- *Its answer*: none until given, then On or Off, given once.
- *Its link key and count*: none, or one. It changes three ways: the install makes its first, takes one from a den's copy, or Reset link makes another.
- *Its seal*: the one it starts a new den with and finishes a waiting den with. It's the first seal the install holds, made as it first joins, handed over as it's first approved, or typed; and from then on the newest a start over on this install made, a den's own or everywhere's. A seal handed over at a later sign-in is that den's alone.
- *For each den*, kept until the install signs in there again or joins it again, which forgets all of it:
  - *the den's seal*, or none;
  - *where it stands*: signed in; signed out, which it has heard; or out for good, the member having left or been removed;
  - *what it remembers*: the den as on, as off, or nothing, and the highest revision of the row it read or wrote;
  - *an off owed*, a *reset owed*, and a *start over waiting*.
- *For each connection*, gone with it: whether the row was read in it, the row as last read with the count of the copy that opened, and the last write it sent, as its switch, key and identity.

An install *may sign* at a den where it holds the den's seal and no start over waits there. It *wants a den on* by what it remembers of the den or, remembering nothing, by its answer; it *keeps a den apart* where it owes an off or wants the den off.

**A den keeps, of a member**

- whether they're in it;
- *the check of their seal*, which a seal typed or handed over must match;
- *their identity*, the one their devices last published, or none;
- *their devices*, each a key with its sessions;
- *their row*: a revision, the switch, a count in the clear, and with a proof the public key, its two signatures and the copy. An off row is the switch alone. A row on with no proof is one a start over cleared, or a Reset link that couldn't sign. It gives the row and its copy to the member's own sessions alone, and shows everyone the proof.

**Whoever holds a lost device keeps** its seals, its sessions until each den ends them, and the link keys it held or reads: one whose copy opens under a seal they hold, at a den they're still signed in to.

## The pass

A pass is an install deciding on one den's row. It runs at a connected den that says `links`, with the answer given: as the den connects, at a new seal, when the den says the row changed, and when the install's key or answer changes. A den that doesn't say `links` is read and written nothing, by a pass or by Reset link. One pass runs at a den at a time, and waits for the den's answer to its write. In order:

1. *The identity.* With a seal for the den, waiting or not, the install publishes the identity that seal makes where the den holds another, or none.
2. *The read.* The copy opens where the install may sign, the row is on with a proof, and the copy opens under the den's seal at the row's revision, to the row's key, with a count on the circle.
3. *The class.* Off, at any revision, an older one too. Else a replay, on below the revision remembered, which is no answer. Else on, where the copy opened. Else no answer.
4. *The take.* A row classed on gives the install its key where that outranks the install's, or the install holds none.
5. *The write*, by the first line that fits. *Reset link* is a pass it runs, or one at a den that owes a reset; *a pass alone* is any other the switch didn't run.

   | The row | By | The install writes |
   | --- | --- | --- |
   | Any | The switch turned off | Off |
   | Not off | An off owed, but under the switch turned on | Off |
   | Off | The switch turned on, where it may sign | Its key |
   | Off | Anything else | Nothing |
   | On | Anything | Its key, where that isn't the copy's key at the copy's count, or the proof doesn't check against the identity its own seal makes; else nothing, and the row is *settled* |
   | No answer, on, newer than remembered, where it may not sign | A pass alone | Nothing, and the row is *left* |
   | The same | Reset link, the row showing the install's own key | Nothing, left, and a reset owed there is paid |
   | The same | Reset link, wanting the den off | Nothing, left |
   | The same | Reset link, wanting it on | The count alone |
   | No answer otherwise | Wanting the den off, but under the switch turned on | Off |
   | | Where it may sign | Its key |
   | | Reset link | The count alone |
   | | Anything else | Nothing |

6. *What a write needs.* Its key goes only where the den holds this install's identity; elsewhere nothing, or under Reset link the count alone. With no key held the install makes its first, at the count after the highest clear count on its connected dens' rows, once each of those was read in its connection and none holds a copy that opened; until then it writes nothing. The count alone needs a key held. A reset owed, at a row on with no proof at the install's count, writes nothing and is paid.
7. *What's remembered* before any write: the row's revision where that's the higher, unless left; off from an off row, which clears an off owed, unless the switch is turning it on; on from a row classed on; and a reset owed as paid where the row is settled, off, or pays it.
8. *Once a connection.* A pass alone, or one for a reset owed, doesn't send again the write its connection sent last, the same switch, key and identity, whether the den took that one or refused it. The count alone is on with neither.
9. *The landing.* A write goes over the revision read. One that lands is remembered as that revision and one more, where that's the higher, on or off as written, with no off and no reset owed. One over a revision that's no longer the row's is refused, and the pass reads and decides again, three times at most: that refusal isn't the connection's write. A key another account in the den shows is refused as `link_taken`, which is.

Its key is written with a proof under the install's identity and a copy under the den's seal, for the revision written. The count alone is on with the install's count, which clears the proof and the copy. Off clears everything.

## The moves

### The member's

- *The answer.* On changes nothing more. Off owes an off at every den the install is in then.
- *Join,* as someone new: the den's seal is the install's, made where it has none, and the den has their account with no identity and no row. Its box, shown once the install is in a den, decides that den: ticked remembers on, unticked remembers off and owes an off. Without a box nothing is remembered. A former member who joins again with another seal has their identity cleared; the row went as they left.
- *Sign in by approval,* on the den password, by another of the member's devices that is signed in there, connected, and holds the den's seal, with digits typed from each device into the other: the new device gets that seal, checked against the den's check, and remembers nothing of the den.
- *Sign in by a recovery code*: the den signs every other device of the member's out, and the new one holds no seal and remembers nothing. *Its seal typed* gives it the den's, checked against the den's check.
- *Signing in again,* either way, at a den the install was signed out of: it forgets what it kept of the den first, its seal there, what it owes and a start over waiting among it, and keeps its link key.
- *The switch,* at a connected den. Off is a pass under the switch turned off. On needs the install to may sign there: with no key held it runs the pass at each connected den not yet read, then a pass under the switch turned on.
- *Reset link,* with the answer given, in four steps: it reads each connected den's row, and counts as missed each den away that it's signed in to and doesn't keep apart; it makes a key at the count after the newest of the install's and the copies it opened, a clear count standing only where it holds no key and opened none, and keeps it; it runs a pass at each connected den in turn, counting one that fails, isn't answered or is refused as missed; and it keeps a reset owed at each den missed. A reset owed has that den's passes decide as Reset link until one pays it or a write lands. A service that stops after the second step loses the writes not yet made and everything owed.
- *A den's Start over,* on the den password, in three steps. The den's answer: its check names a new seal, the member's identity goes, the row's proof and copy go at its next revision where it had a proof, the switch and count staying, and every other device is signed out. Then the new seal is kept as that den's. Then a start over waiting there is cleared. Between the first and the second the install still holds the old seal: a pass then publishes the old identity again and, unless a start over waits there, writes its key under the old seal. After the three the new seal is the install's, and where that finished the last waiting den, Reset link runs.
- *Start over everywhere*: one new seal. Each den in turn that is connected, with its password given, starts over with it as above. From the first that does, the seal is the install's and a start over waits at every other den the install is in, which each later den's third step clears. With none done nothing changes; otherwise Reset link runs. At a waiting den the install may not sign, so it opens nothing, Reset link writes the count alone, and the switch refuses to turn it on.
- *Finish*: a waiting den's Start over with the install's seal, on its password, then Reset link once none waits. The install's seal is the one Start over everywhere made unless a den's own Start over has made another since.
- *Sign a device out,* from any signed-in device, itself included: the den forgets that device's key and closes its socket. A connected device hears at once, one away as it next connects, and from then on reads and writes nothing there. It keeps its link key, and what it kept of the den until it signs in again.
- *Leave,* on a session alone: the den deletes the row and closes every socket of the member's. A connected install is out for good; one away learns only that it's signed out.
- *A connection* drops, or comes up as a new one with nothing read and nothing sent. The service stopping and starting makes every connection new and loses a move it was partway through.
- *A restore* from a backup brings back everything the install kept as the backup was made, with the same device keys.

### A den's alone

A den can't open a copy or make a proof. Its staff can remove or ban the member, which goes as a leave. Alone, it can:

- *drop the row*, which reads as no answer;
- *replay an older row*, whole: an on row reads as no answer to a device that remembers a later revision, and as it is to one that remembers nothing; an off row reads as off;
- *serve an off row* nobody wrote, since off needs nothing of the member's;
- *serve a row at any revision*: the copy, sealed for the revision it was written at, opens at no other, and a device that may sign remembers the revision served;
- *hold a write back*, an off or any other, answering that it landed and going on serving the row;
- *set the clear count* to anything;
- *answer `link_taken`* to a key no other account shows;
- *sign a device out*, close a connection, or keep a session it should have ended;
- *give the member keys of its own*, so the identity it shows isn't the one their seal makes: an install's key isn't written there while the den keeps showing its own.

### Whoever holds a lost device

With a session at a den they can turn it off, write the count alone, leave it, and sign a device out. With the den's seal too they can publish the identity it makes and write a key with its proof and copy, at any count: one of their own, its public half above or below the member's, or any key they hold or have read. They can't start over, which takes the den password; sign another device in, which takes the password and an approval or a recovery code; or approve one, which takes digits typed from one device into the other. A den's Start over, a sign-in by a recovery code, a sign-out and a leave each end their session there.

## What holds

Each is checked by the model after every move. 12 to 14 are of states *at rest*, where no pass would change anything, and 11 and 15 of every way the passes can come to rest.

1. An install with no answer holds no key and decides nothing.
2. A key is held only as made, or from a copy that opened.
3. A pass remembers a den on only from a copy that opened, or a write of on that landed. So a den that says on with nothing that opens is never taken as on.
4. Off is written only by the switch turned off, by an off owed, or over a row that is no answer, by an install that wants the den off; and in that last case never over an on row newer than it remembers where it may not sign.
5. The count alone is written only by Reset link, where the install may not sign or the den holds another identity, and wants the den on; and at a den that keeps to the protocol, never over a proof of the install's own key.
6. Over an off row only the settings' switch writes.
7. A row left is not written, and nothing of it is remembered but a reset owed there as paid.
8. A key is written with its proof only by an install that may sign there, where the den holds its identity, and that wants the den on, opened its copy, or has its switch turned on.
9. The install that pressed Start over everywhere seals nothing with the seal a den held when it was left waiting, unless it signs in to that den again first.
10. Reset link always makes a key, which outranks the install's unless a copy it opened did.
11. Once a den makes no further move, the passes come to rest.
12. A den alone brings no key Reset link replaced back to a den that showed the key in its place, at rest.
13. With dens that keep to the protocol and no lost device, at rest: installs that open a den's copy hold its key at its count.
14. The same, at rest: once Reset link ran whole, no den the install was signed in to at the press, hasn't signed in to again, is connected to and doesn't keep apart still shows the proof it did then.
15. Once Start over everywhere has finished at every den its install is in, whoever holds the lost device is signed in to no den an install of the member's is in, every install is signed in again wherever it was, connected, with that den's seal, and the installs are settled, Reset link on any of them leaves every install, and every row at a den one of them is in, on one key the holder hasn't. The installs are *settled* where each holds the same key at the same count and every den any of them is in shows it, or is off.

What they leave out, each a trace the model plays:

- *4* is the install's choice of off, which isn't always the member's: an off row is taken from whoever wrote or serves it, the holder of a lost device with a session or the den, and the install then writes off itself over a row dropped.
- *5* keeps a proof of the install's own key only by a row it can place. A den that shows keys of its own and serves the row at another revision, so that nothing opens, has an install that owes a reset there clear that proof.
- *9* stops at a sign-in again, which forgets that the den waits. Signed out of a waiting den, by whoever holds the lost device, by the den or by itself, and approved there again by an install still on the old seal, the pressing install may sign with that seal: it writes the key Reset link made under it, where the lost device reads it, and nothing waits there to be finished, though the den's own Start over still starts it over.
- *9* is of the pressing install. Another install, signed in again where the start over finished, takes the new key there and writes it at the waiting den under the old seal; finishing that den resets the link for that.
- *10* doesn't make the new key outrank the install's old one. Counts go round a circle, where three keys can each outrank the next: a key written straight across from the install's, under a higher public half, outranks it, and the key Reset link makes after that one is outranked by the old.
- *11* bounds no connection. A den that goes on serving other rows draws a write for each: the key over a row dropped, off once an off row was served and the row dropped, the key again once the newest row was served and dropped.
- *12* is of a den that showed the newer key. A den that replays an older row to an install holding no key gives it that key, which it writes at a den with no row of its own to outrank it.
- *14* asks for a press that ran whole. A service stopped after the key is kept leaves a den where the install may not sign showing the proof it did, with nothing owed.
- *14* stops at a sign-in again, which forgets a reset owed, as it does an off owed. With the den's seal the row heals by its copy, the install's key outranking it; signed in by a recovery code, not until its seal is typed.
- *15* asks for settled installs, which nothing on the page shows. Reset link pressed as soon as an install is signed in again, before its passes have run, or while one is away holding the same key at another count, can be written over by what that install holds.
- *15* without its last Reset link doesn't hold: an install on a waiting den's old seal takes a key the holder writes there and carries it past the finish, and one that was away while the holder wrote counts round the circle brings its old key back.
- *15* reaches the dens its install is in. Where the lost device is still signed in to a den of another install's, that install writes each key Reset link makes there, under the seal the lost device holds, and takes any key written there; and that den, never started over, keeps that seal, as does the other install for the dens it joins next.
- A proof the count alone cleared is written again by an install that may sign there and wants the den on, with the key it holds, which may be the one the reset replaced; where that is the write its connection sent last, only once it connects anew.
- A start over clears the copy. So an install that remembers a den off from before another turned it on, and starts that den over before it reads the other's row, writes off again.
- An off reaches an install only through its den. An install that never read it, at a den that dropped it or holds it back, takes the row as it's served and writes the member's key there.
- A restore from a backup made before a start over brings the old seal back with nothing waiting, on a device the den never signed out: the install publishes the old identity there and writes its key under the old seal.
