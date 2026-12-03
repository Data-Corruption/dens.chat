# Spike m26-pane: one pane over two dens' threads

Whether `MessagePane` can show a linked person's DM threads, one a den, as one conversation under its window of 200 rows. It informs M26.4, which removes it.

`pane.patch` is the whole spike, against `b92bcbc`; it applies to `m26-checks` at `30f330e` the same.

- `internal/ui/src/core/merged.js`: the merged run, pure functions beside `paging.js`.
- `internal/ui/src/chat/conversation.js`: its loads, over a `get(thread, query)`, and `locate`, which finds a den's page around a time.
- `internal/ui/src/chat/messages.jsx`: `MessagePane` takes the other dens' threads as an optional `also`, for reading only.
- `internal/ui/test/fakeden.js`: a den that pages as `den/chat.go`'s `History` does, and as `cache.Page` does while offline, counting what it's asked.
- `internal/ui/test/merged.test.js` (18 tests) and `mergedpane.test.js` (3, the pane mounted).

```sh
git apply spikes/m26-pane/pane.patch
./scripts/test.sh -js           # 610 tests: main's 589 and these 21
go test ./internal/ui/...
```

"Run" below means the test named asserts it, each number among them. "Read" means it follows from the code and nothing ran it. A test is named by how its name starts.

## What the code gives the merge

- A den's IDs are its own counter. Two dens' IDs don't compare, and repeat: both threads can hold a message `1042`. A row is named by its den and its ID together.
- A message's time is `created_at`, its den's wall clock in milliseconds as the den inserted it (`den/chat.go`, `d.now().UnixMilli()`). Nothing keeps it from stepping back against the ID.
- History pages by ID alone: `before`, `after` and `around` an ID, which need not exist. Nothing pages by time: not the den's route, not the client's, and the cache keeps no time outside a message's sealed body.

## 1. Merging two histories under 200 rows

**Holds.** Run.

Each den keeps a part: a stretch of its own thread, paged by its own cursor. Nothing shows past a part's oldest or newest row while its den has more that way, since the other den's rows out there may have this den's between them. Those rows are held, hidden, until the lagging den is paged up to them, and a load asks the one den that holds the run back.

- Older and newer pages work with a cursor a den. After every load the run is a whole stretch of the full merge and at most 200 rows (`sound`, in every test that loads). 3,000 random loads, cuts, live messages, jumps, deletes and retention passes over two, three and four dens keep it so, holding 308 rows at most ("a random walk").
- A dense thread beside a sparse one costs the fetches it would alone ("older and newer pages work"). To the top from the newest:

  | Rows, den a : den b | Fetches, a + b | Loads | Most shown | Most held |
  | --- | --- | --- | --- | --- |
  | 5005 alone | 101 | 100 | 200 | 201 |
  | 5000 : 5 | 100 + 1 | 104 | 200 | 251 |
  | 5000 : 500 | 100 + 10 | 207 | 200 | 252 |
  | 2500 : 2500 | 50 + 50 | 147 | 200 | 252 |
  | 5 : 5000 | 1 + 100 | 104 | 200 | 252 |

  A load that needs no fetch shows rows already held, so loads outnumber fetches: at 5000 : 500 a load shows about 27 rows, where one den alone shows 50.
- A den with no row left in the 200 is still paged from where it stood. It keeps its first row past each cut, hidden, and its place survives that row's deletion, since an anchor ID need not exist ("a den with no row left").
- A page shorter than asked, as the byte budget makes, ends nothing; only `has_older` and `has_newer` do: 340 rows in pages of 7 and 3 take 43 and 14 fetches. An empty page from a den that says it has more, as the service's dropping of rows past their time can make, names no ID to ask before, and the run goes on without that den that way ("a page that holds fewer").
- The mounted pane pages 120 and 30 rows back to where both threads start, den a asked `before=80` and `before=30` ("MessagePane pages one conversation").

**The sort** is each den's `created_at`, never earlier than the row before it in its own den, then the den's place in the list, then the ID.

- **Skew.** A row shows above another den's row sent less than the skew before it, and no other pair moves. With one person writing through den a and the other answering through den b, 300 answers coming 2 to 120 seconds after what they answer: none show above it at a skew of 0 or 1 s, 50 at 5 s, 150 at 30 s, and all 300 at 5 minutes ("a den whose clock runs behind").
- **Ties.** The same millisecond in two dens shows in the order of the dens ("two dens' rows merge"), which has to be the same in every pane. The spike takes the pane's own den first; the build sorts the dens by ID.
- **A den's clock set back.** Its rows keep their own order, but where the other den's rows land near the step depends on which of its rows are held, so a row there can change place as a page loads ("a den whose clock was set back"). The spike shows it and doesn't solve it.

## 2. Live tails

**Holds while the dens' clocks agree.** Run for where a message goes; read for what the list then does.

- At the bottom, a message from either den joins the run, and the run gives up its oldest rows at 200 ("a message from either den"). The mounted pane draws one that comes on the event stream, and ignores one from another channel of that den.
- A message is placed by its den's clock, so it's the last row only if no other den's clock runs ahead. From a den 30 s behind, with the other den taking a message every 2.5 s, it lands 12 rows above the bottom; at 5 s, 2; at 1 s, none ("a message from the den whose clock runs behind"). Read: the pane still pins the bottom and marks that den read, so the member may never see it: `atTail`, `anchor = { bottom }` and the "N new messages" bar all assume a new message is last.
- Scrolled up in a full run, nothing shown changes: each den keeps its first new message hidden, then only notes it has more. Fifty-four messages leave two more rows held, and scrolling down takes one page from each den ("a run the member reads further up").
- While one den's part has let go of its newest, a message from the other changes nothing shown ("while one den's part").
- Events that come while a den's page is out apply again on what the load makes, as in `MessagePane` today ("events that come while").

## 3. Pages from the cache

**Holds.** Run against `cache.Page`'s rules written out again, not against the cache.

- With den b offline and the newest 80 of its 200 messages kept, den a pages its 1,000 from its den in 20 fetches. Den b answers its newest page and the one before from what was kept and refuses the next, once; the run marks it and doesn't ask it again that way ("an offline den's part").
- Past where den b's kept part ends, den a's rows show without den b's. `view().stuck` names the den for the line that says so; drawing the line isn't built.
- An offline den with nothing kept leaves the other den its whole conversation, and one whose thread was kept whole is never refused ("an offline den with nothing kept").
- Read: opening waits for every den's newest page, and a den that's still connecting isn't refused at once (`cachedHistory` refuses only in `StateOffline`), so it holds the first paint.

## 4. A jump to a message

**Holds, at a cost in fetches.** Run.

- A link, a quote and a notification each name the den, the channel and the message, and the pane takes one for any of its threads. The message's own den answers one page `around` it. The mounted pane opens on a link to den b's message that way, and pages each den to both ends from there ("MessagePane opens one conversation").
- The other den's rows around that time have no query, so `locate` halves the other den's IDs, a page a probe, until one straddles the time. Fetches at most, by messages in that thread ("finding the other den's page"):

  | Messages | Probes of 50 | Probes of 2, then the page |
  | --- | --- | --- |
  | 100 | 3 | 8 |
  | 1,000 | 7 | 13 |
  | 10,000 | 9 | 15 |
  | 100,000 | 12 | 18 |

  A den that counts across many channels, and one whose IDs jumped to microseconds at a restore, take at most one more. A time inside the newest page takes that page alone.
- The run after a jump holds both dens' rows on each side of the message, and pages both ways from there. Between two threads of 3,000, the other den's page takes 5 to 7 fetches ("a jump to a message of either den").
- An offline den refuses a probe by ID, so its kept part is walked back from its newest, a page at a time, ten at most. Where the time isn't in what was kept, the jump shows the other den alone ("a jump while the other den is offline").
- Read: each probe goes through `cachedHistory` and `keepPage`, so a jump leaves a run a probe in the cache; probes of 50 keep them page-sized.

## 5. A read position a den

**Holds.** Run.

- Each thread keeps its own position. The New line goes above the earliest row unread in its own den, once. Rows under it can be the other den's, already read: 12 of 30 in the test ("each den keeps its own read position").
- Marking read sends each den its own newest ID, to its own channel, and a den with nothing unread is sent nothing. The mounted pane draws one New line and sends one `PUT` to each den on leaving ("MessagePane shows two dens' threads").
- Read: `MarkRead` goes straight to the den, and the pane moves its position before the `PUT` and drops a failure, so a read made while a den is offline is lost until that den's next message.

## Not run

Nothing with a layout: the anchor that holds the view as rows land, `far()`'s cuts, the pin to the bottom and `atBottom`. The merge changes one thing they rely on: a load still adds rows only at the run's ends, but a new message from a den whose clock is behind lands inside it.

## The picks

- **One conversation in v1.19.0: holds.** The merge fits under the window of 200 rows without rebuilding the pane: the merged run has `paging.js`'s shape, and reading it took 180 lines added to `messages.jsx` and 34 changed. Two limits come with it: the order across dens is only as good as the dens' clocks, and a jump costs up to a dozen fetches.
- **Notes as one row and one conversation by the same pane: holds.** The run takes any number of dens, run with four, and asks each for `200 / dens` rows a page at most.
- The fallback isn't needed.

## For M26.4

- **The shape.** A part a den in `paging.js`'s shape, with `low` and `high` set as rows land and left alone by deletes; the run shown derived from them; `from` and `to` only where a cut holds it. A den's event goes to its own part through `paging.js`'s functions unchanged.
- **Never an ID without its den.** `around` another den's ID answers an unrelated page, not an error. An event's ID, and a retention pass's `through`, are its den's alone.
- **What the pane still keys by a bare ID** (read): `menu`, `editing`, `deleting`, `forwarding`, `forwarded`, `reacting`, `removing`, `saving`, `replyTo`, `sharing` and `viewing`; and `react`, `onUpdated`, `onPolled`, `gone` and the disappearing timer, which change `list` and not the run. Each row also needs its own den's `role`, `keys`, `gate`, `limits`, emoji and `closed`, which the pane takes once.
- **A load ends before the list draws it.** The list looks at its ends as it draws, so `loading` is cleared before `setList`, not after an `await`: left set, the list stops paging until the next scroll. The mounted test fails on it.
- **Skew.** Each side remembers its own den, so a conversation can change den every turn, which is when skew shows. Starting the box at the den of the newest message would keep both sides in one den. The protocol has no field for a den's clock; a new message's `created_at` against the time it arrived gives the offset.
- **A new message isn't always last.** Decide what the list does with one that lands above the bottom before it's marked read.
- **A load's size.** Go on fetching until a page's worth of rows shows, or the list moves in short steps beside a sparse den.
- **Opening.** Don't hold the first paint for the slowest den.
- **Offline.** Keep an offline den's unsent read, and reload the run when the den is back, as the pane does on a den's reset.

## What the plan doesn't say

- M26.4's gate and files are the page's alone. That holds only with the jump found by halving IDs: a query by time is additive on the den's route, and also takes the client's route and a time the cache can find.
- "The box names the den the next message goes through and remembers it for that person" is where the order's dependence on the dens' clocks comes from.
