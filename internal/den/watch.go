package den

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strconv"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Watch together: each voice channel's room, a queue of YouTube videos
// whose first is the one playing. The database keeps the queue, where the
// first video stood at the room's last change, the counter that orders
// changes, and whether staff alone change it. The call keeps the rest in
// memory: who has the room open, and whether it plays and since when, so
// a call's end and a restart leave it paused. The room is the call's: its
// state goes to the sockets holding its members' calls, and its frames come
// from them alone, each under the registry's lock, which orders them
// against the calls' own changes.

// roomWatch is what a call keeps of its channel's room.
type roomWatch struct {
	// playing says the first video plays, counted on from start, a reading
	// of time.Now() whose monotonic clock a step of the wall clock, a hold
	// or a host's sleep doesn't move.
	playing bool
	start   time.Time
	// quiet is when the room's last viewer with a live socket went, while
	// viewers whose calls are held remain: where it pauses if none of them
	// comes back.
	quiet time.Time
	// unplayable holds the viewers YouTube refused the first video, said
	// at counter unplayableAt.
	unplayable   map[int64]bool
	unplayableAt int64
	// gone is set as the room's channel is deleted, its rows with it.
	gone bool
}

// position is where the first video stands at now, from stored, where it
// stood at the room's last change.
func (w *roomWatch) position(stored int64, now time.Time) int64 {
	stored = min(max(stored, 0), denproto.MaxWatchPosition)
	if !w.playing {
		return stored
	}
	return min(stored+max(now.Sub(w.start).Milliseconds(), 0), denproto.MaxWatchPosition)
}

// moved follows a change of the first video or of where it stands: it
// plays from now, or doesn't, and what viewers were refused was of the
// state before.
func (w *roomWatch) moved(playing bool, now time.Time) {
	w.playing, w.start = playing, now
	clear(w.unplayable)
}

// watchRoom is a room as the database keeps it.
type watchRoom struct {
	position, counter int64
	staff             bool
	queue             []watchEntry
}

type watchEntry struct {
	id, by int64
	video  string
}

// loadWatch reads a voice channel's room; one never changed is empty.
func loadWatch(ctx context.Context, q querier, cid int64) (watchRoom, error) {
	var w watchRoom
	err := q.QueryRowContext(ctx, `SELECT position_ms, counter, staff_controls FROM den_watch WHERE channel_id = ?`, cid).
		Scan(&w.position, &w.counter, &w.staff)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return w, err
	}
	rows, err := q.QueryContext(ctx, `SELECT id, added_by, video FROM den_watch_queue WHERE channel_id = ? ORDER BY place, id`, cid)
	if err != nil {
		return w, err
	}
	defer rows.Close()
	for rows.Next() {
		var e watchEntry
		if err := rows.Scan(&e.id, &e.by, &e.video); err != nil {
			return w, err
		}
		w.queue = append(w.queue, e)
	}
	return w, rows.Err()
}

// writeWatch writes a room's row as w holds it, made as the room is first
// changed, with whatever change does to its queue, in one transaction.
func (d *Den) writeWatch(ctx context.Context, cid int64, w *watchRoom, change func(*sql.Tx) error) error {
	return d.tx(ctx, func(tx *sql.Tx) error {
		if change != nil {
			if err := change(tx); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO den_watch (channel_id, position_ms, counter, staff_controls) VALUES (?, ?, ?, ?)
			ON CONFLICT (channel_id) DO UPDATE SET position_ms = excluded.position_ms, counter = excluded.counter,
			staff_controls = excluded.staff_controls`, cid, w.position, w.counter, w.staff)
		return err
	})
}

// addVideos puts videos at the end of a room's queue in tx, and in w with
// the IDs they're given.
func addVideos(ctx context.Context, tx *sql.Tx, cid, by int64, w *watchRoom, videos []string) error {
	for _, v := range videos {
		res, err := tx.ExecContext(ctx, `INSERT INTO den_watch_queue (channel_id, video, added_by, place)
			VALUES (?, ?, ?, (SELECT coalesce(max(place), 0) + 1 FROM den_watch_queue WHERE channel_id = ?))`, cid, v, by, cid)
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		w.queue = append(w.queue, watchEntry{id: id, by: by, video: v})
	}
	return nil
}

// watchFrame takes a room's frame from a socket, whose room is the
// channel of the call it holds. A frame past the member's budget for writes
// is refused, and one that doesn't parse, comes from a socket holding no
// call, or was made against an older state, is dropped.
func (d *Den) watchFrame(ctx context.Context, s *Session, sock *socket, t string, raw []byte) {
	limited := d.Allow(LimitWrite, strconv.FormatInt(s.MemberID, 10)) != nil
	frame, err := denproto.ParseWatchFrame(t, raw)
	if err != nil {
		return
	}
	if req, ok := frame.(*denproto.WatchChannel); ok {
		d.watchChannel(ctx, sock, *req, limited)
		return
	}
	r := &d.calls
	r.mu.Lock()
	defer r.mu.Unlock()
	c := r.byMember[sock.member]
	if c == nil || c.sock.Load() != sock {
		return
	}
	cid, room := c.channel, r.rooms[c.channel]
	if room == nil || room.watch.gone {
		return
	}
	refuse := func(reason string) {
		sock.voice(denproto.EventWatchRefused, denproto.WatchRefused{ChannelID: denproto.FormatID(cid), What: t, Reason: reason})
	}
	if limited {
		refuse(denproto.VoiceRateLimited)
		return
	}
	now := time.Now()
	w := &room.watch
	switch t {
	case denproto.EventWatchOpen:
		if open := frame.(*denproto.WatchOpen).Open; c.viewing != open {
			c.viewing = open
			passed, _ := d.watchViewersLocked(ctx, cid, room, now)
			d.publishWatchLocked(ctx, room, cid, nil, nil, passed)
		}
		return
	case denproto.EventWatchStaff:
		if !c.staff {
			refuse(denproto.VoiceForbidden)
			return
		}
	case denproto.EventWatchPlay, denproto.EventWatchSeek, denproto.EventWatchNext, denproto.EventWatchEnded, denproto.EventWatchUnplayable:
		if !c.viewing {
			return
		}
	}
	stored, err := loadWatch(ctx, d.db, cid)
	if err != nil {
		d.log.Errorf("read the room of channel %d: %v", cid, err)
		refuse(denproto.VoiceFailed)
		return
	}
	// An end and an unplayable are any viewer's, staff muted or not, since
	// each says what their player saw.
	switch t {
	case denproto.EventWatchEnded, denproto.EventWatchUnplayable:
	default:
		if reason := d.mayChangeWatchLocked(c, stored.staff); reason != "" {
			refuse(reason)
			return
		}
	}

	// A change sets write to change the queue's rows, if it does, and moved
	// where it changes the first video or where it stands, which raises
	// the counter; playing is whether the room plays after it.
	var write func(*sql.Tx) error
	moved, playing := false, w.playing
	firstLeaves := func() {
		gone := stored.queue[0].id
		write = func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, `DELETE FROM den_watch_queue WHERE id = ?`, gone)
			return err
		}
		stored.queue = stored.queue[1:]
		stored.position, moved, playing = 0, true, w.playing && len(stored.queue) > 0
	}
	switch f := frame.(type) {
	case *denproto.WatchPlay:
		if f.Counter != stored.counter || f.Playing == w.playing || len(stored.queue) == 0 {
			return
		}
		stored.position, moved, playing = w.position(stored.position, now), true, f.Playing
	case *denproto.WatchSeek:
		if f.Counter != stored.counter || len(stored.queue) == 0 {
			return
		}
		stored.position, moved = f.PositionMS, true
	case *denproto.WatchCounter:
		if f.Counter != stored.counter || len(stored.queue) == 0 {
			return
		}
		switch t {
		case denproto.EventWatchEnded:
			if !w.playing {
				return
			}
			firstLeaves()
		case denproto.EventWatchNext:
			firstLeaves()
		case denproto.EventWatchUnplayable:
			if w.unplayable == nil || w.unplayableAt != stored.counter {
				w.unplayable, w.unplayableAt = map[int64]bool{}, stored.counter
			}
			w.unplayable[c.member] = true
			if passed, changed := d.watchViewersLocked(ctx, cid, room, now); changed {
				d.publishWatchLocked(ctx, room, cid, nil, nil, passed)
			}
			return
		}
	case *denproto.WatchAdd:
		if len(stored.queue) >= denproto.MaxWatchQueue {
			refuse(denproto.RefusedFull)
			return
		}
		if len(stored.queue) == 0 {
			stored.position, moved, playing = 0, true, hasViewer(room)
		}
		write = func(tx *sql.Tx) error { return addVideos(ctx, tx, cid, c.member, &stored, []string{f.Video}) }
	case *denproto.WatchEntryRef:
		i := entryIndex(stored.queue, f.Entry)
		switch {
		case i < 0:
			return
		case i == 0:
			firstLeaves()
		default:
			gone := stored.queue[i].id
			stored.queue = slices.Delete(stored.queue, i, i+1)
			write = func(tx *sql.Tx) error {
				_, err := tx.ExecContext(ctx, `DELETE FROM den_watch_queue WHERE id = ?`, gone)
				return err
			}
		}
	case *denproto.WatchMove:
		order, ok := moveEntry(stored.queue, f.Entry, f.Before)
		if !ok {
			return
		}
		stored.queue = order
		write = func(tx *sql.Tx) error {
			for i, e := range order {
				if _, err := tx.ExecContext(ctx, `UPDATE den_watch_queue SET place = ? WHERE id = ?`, i+1, e.id); err != nil {
					return err
				}
			}
			return nil
		}
	case *struct{}: // a clear
		if len(stored.queue) == 0 {
			return
		}
		stored.queue = nil
		stored.position, moved, playing = 0, true, false
		write = func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, `DELETE FROM den_watch_queue WHERE channel_id = ?`, cid)
			return err
		}
	case *denproto.WatchStaff:
		if f.On == stored.staff {
			return
		}
		stored.staff = f.On
	default:
		return
	}
	if moved {
		stored.counter++
	}
	if err := d.writeWatch(ctx, cid, &stored, write); err != nil {
		d.log.Errorf("change the room of channel %d: %v", cid, err)
		refuse(denproto.VoiceFailed)
		return
	}
	if moved {
		w.moved(playing, now)
	}
	d.publishWatchLocked(ctx, room, cid, &stored, nil, "")
}

// mayChangeWatchLocked says why a member of a call may not change its
// room, or "": staff muted them, or staff alone change it and they aren't
// staff. The caller holds the registry's lock.
func (d *Den) mayChangeWatchLocked(c *call, staffControls bool) string {
	switch {
	case d.calls.staffMuted[c.member]:
		return denproto.RefusedStaffMuted
	case staffControls && !c.staff:
		return denproto.RefusedStaffControls
	}
	return ""
}

// hasViewer reports whether anyone in a call has its room open.
func hasViewer(room *callRoom) bool {
	return slices.ContainsFunc(room.members, func(x *call) bool { return x.viewing })
}

// entryIndex is where an entry is in the queue, or -1.
func entryIndex(queue []watchEntry, entry string) int {
	id, err := denproto.ParseID(entry)
	if err != nil {
		return -1
	}
	return slices.IndexFunc(queue, func(e watchEntry) bool { return e.id == id })
}

// moveEntry puts an entry before another, or last, and reports whether
// that changes the queue. The first video stays first, and nothing goes
// before it: a move to the top lands second.
func moveEntry(queue []watchEntry, entry, before string) ([]watchEntry, bool) {
	i := entryIndex(queue, entry)
	if i <= 0 {
		return nil, false
	}
	moving := queue[i]
	order := slices.Delete(slices.Clone(queue), i, i+1)
	at := len(order)
	if before != "" {
		if at = entryIndex(order, before); at < 0 {
			return nil, false
		}
		at = max(at, 1)
	}
	order = slices.Insert(order, at, moving)
	if at == i {
		return nil, false
	}
	return order, true
}

// watchViewersLocked follows a change in who has a room open, or in whose
// sockets are live. As its last viewer goes, it pauses where it stood as
// the last live socket among them went; while viewers with live sockets
// remain, it passes over a video YouTube refused every one of them. It
// returns the video passed over, and whether the room changed. The caller
// holds the registry's lock.
func (d *Den) watchViewersLocked(ctx context.Context, cid int64, room *callRoom, now time.Time) (string, bool) {
	w := &room.watch
	if w.gone {
		return "", false
	}
	viewers, live, refused := 0, 0, 0
	for _, x := range room.members {
		if !x.viewing {
			continue
		}
		viewers++
		if x.sock.Load() != nil {
			live++
			if w.unplayable[x.member] {
				refused++
			}
		}
	}
	switch {
	case live > 0:
		w.quiet = time.Time{}
	case viewers > 0 && w.quiet.IsZero():
		w.quiet = now
	}
	switch {
	case viewers == 0:
		at := now
		if !w.quiet.IsZero() {
			at = w.quiet
		}
		w.quiet = time.Time{}
		return "", d.pauseWatchLocked(ctx, cid, w, at)
	case live > 0 && refused == live:
		return d.passWatchLocked(ctx, cid, w, now)
	}
	return "", false
}

// pauseWatchLocked pauses a playing room where it stood at at, and
// reports whether it played. A playing room's row was written as it
// started, and a deleted channel's went with it, so this makes none. The
// caller holds the registry's lock.
func (d *Den) pauseWatchLocked(ctx context.Context, cid int64, w *roomWatch, at time.Time) bool {
	if !w.playing {
		return false
	}
	played := max(at.Sub(w.start).Milliseconds(), 0)
	w.moved(false, at)
	// Memory says paused whatever comes of the write, so a closing socket's
	// context doesn't stop it.
	if _, err := d.db.ExecContext(context.WithoutCancel(ctx), `UPDATE den_watch SET position_ms = min(position_ms + ?, ?), counter = counter + 1
		WHERE channel_id = ?`, played, denproto.MaxWatchPosition, cid); err != nil {
		d.log.Errorf("pause the room of channel %d: %v", cid, err)
	}
	return true
}

// passWatchLocked passes over the first video, as an end does, where the
// viewers who refused it did so at the room's counter. It returns the
// video, and whether it passed it. The caller holds the registry's lock.
func (d *Den) passWatchLocked(ctx context.Context, cid int64, w *roomWatch, now time.Time) (string, bool) {
	stored, err := loadWatch(ctx, d.db, cid)
	if err != nil {
		d.log.Errorf("read the room of channel %d: %v", cid, err)
		return "", false
	}
	if stored.counter != w.unplayableAt || len(stored.queue) == 0 {
		clear(w.unplayable)
		return "", false
	}
	first := stored.queue[0]
	stored.queue = stored.queue[1:]
	stored.position = 0
	stored.counter++
	if err := d.writeWatch(ctx, cid, &stored, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM den_watch_queue WHERE id = ?`, first.id)
		return err
	}); err != nil {
		d.log.Errorf("pass over a video in the room of channel %d: %v", cid, err)
		return "", false
	}
	w.moved(w.playing && len(stored.queue) > 0, now)
	d.log.Debugf("The room of channel %d passed over a video its viewers couldn't play", cid)
	return first.video, true
}

// publishWatchLocked tells the members of a call where its room stands,
// on every socket that holds a call in it, or only on to, as
// publishSoundingLocked does: from stored, or the database where it's nil.
// passed names a video passed over just now. The caller holds the
// registry's lock.
func (d *Den) publishWatchLocked(ctx context.Context, room *callRoom, cid int64, stored *watchRoom, to *socket, passed string) {
	if room.watch.gone {
		return
	}
	// older are the sockets whose clients would drop a room with a repeat.
	subs, older := map[*Sub]bool{}, map[*Sub]bool{}
	for _, x := range room.members {
		if sock := x.sock.Load(); sock != nil && sock.sub != nil && (to == nil || sock == to) {
			if sock.repeats.Load() {
				subs[sock.sub] = true
			} else {
				older[sock.sub] = true
			}
		}
	}
	if len(subs)+len(older) == 0 {
		return
	}
	if stored == nil {
		s, err := loadWatch(ctx, d.db, cid)
		if err != nil {
			d.log.Errorf("read the room of channel %d: %v", cid, err)
			return
		}
		stored = &s
	}
	state := denproto.WatchState{ChannelID: denproto.FormatID(cid), Counter: stored.counter,
		Playing: room.watch.playing && len(stored.queue) > 0, PositionMS: room.watch.position(stored.position, time.Now()),
		StaffControls: stored.staff, Queue: []denproto.WatchEntry{}, Viewers: []string{}, Passed: passed}
	for _, e := range stored.queue {
		state.Queue = append(state.Queue, denproto.WatchEntry{ID: denproto.FormatID(e.id), Video: e.video, By: denproto.FormatID(e.by)})
	}
	for _, x := range room.members {
		if x.viewing {
			state.Viewers = append(state.Viewers, denproto.FormatID(x.member))
		}
	}
	send := func(to map[*Sub]bool) {
		if len(to) == 0 {
			return
		}
		if err := d.Hub.Ephemeral(denproto.EventWatchState, state, func(sub *Sub) bool { return to[sub] }); err != nil {
			d.log.Errorf("announce a room: %v", err)
		}
	}
	send(subs)
	state.Queue = eachOnce(state.Queue)
	send(older)
}

// eachOnce is a queue with each video's first entry alone, so the first
// video stays the one playing.
func eachOnce(queue []denproto.WatchEntry) []denproto.WatchEntry {
	out := make([]denproto.WatchEntry, 0, len(queue))
	seen := map[string]bool{}
	for _, e := range queue {
		if !seen[e.Video] {
			seen[e.Video] = true
			out = append(out, e)
		}
	}
	return out
}

// Hooks of the calls' own changes, each with the registry's lock held.

// watchCallStartedLocked gives a call that starts or is taken back its
// room as it stands, on its socket alone; a viewer's call taken back has a
// live socket again.
func (d *Den) watchCallStartedLocked(c *call, sock *socket) {
	room := d.calls.rooms[c.channel]
	if room == nil {
		return
	}
	ctx := context.Background()
	if c.viewing {
		if passed, changed := d.watchViewersLocked(ctx, c.channel, room, time.Now()); changed {
			d.publishWatchLocked(ctx, room, c.channel, nil, nil, passed)
			return
		}
	}
	d.publishWatchLocked(ctx, room, c.channel, nil, sock, "")
}

// watchHeldLocked follows a viewer whose call is held: their socket isn't
// live, so the room no longer waits for them to say a video won't play.
func (d *Den) watchHeldLocked(c *call) {
	room := d.calls.rooms[c.channel]
	if room == nil || !c.viewing {
		return
	}
	ctx := context.Background()
	if passed, changed := d.watchViewersLocked(ctx, c.channel, room, time.Now()); changed {
		d.publishWatchLocked(ctx, room, c.channel, nil, nil, passed)
	}
}

// watchDroppedLocked follows a call taken out of its room: a viewer's
// going is the others' to hear.
func (d *Den) watchDroppedLocked(c *call, room *callRoom) {
	if !c.viewing {
		return
	}
	ctx := context.Background()
	passed, _ := d.watchViewersLocked(ctx, c.channel, room, time.Now())
	d.publishWatchLocked(ctx, room, c.channel, nil, nil, passed)
}

// watchStoppedLocked pauses a call's room as the den stops, where it stood
// as its last live socket went, since a restart ends every call.
func (d *Den) watchStoppedLocked(cid int64, room *callRoom) {
	w := &room.watch
	if w.gone {
		return
	}
	at := time.Now()
	if !w.quiet.IsZero() {
		at = w.quiet
	}
	d.pauseWatchLocked(context.Background(), cid, w, at)
}

// watchChannel adds the YouTube links of a text channel's past days to the
// room of the sender's call, oldest first, until the queue is full, and
// tells the sender alone how many it added and left. Whether the member
// may change the room is checked before a message is read, so one refused
// costs the den no scan. The messages are read with the registry's lock
// let go, as a sound's file is opened, and what was checked is checked
// again once it's taken.
func (d *Den) watchChannel(ctx context.Context, sock *socket, req denproto.WatchChannel, limited bool) {
	r := &d.calls
	r.mu.Lock()
	c := r.byMember[sock.member]
	if c == nil || c.sock.Load() != sock {
		r.mu.Unlock()
		return
	}
	cid, staff, roles := c.channel, c.staff, c.roles
	refused := denproto.VoiceRateLimited
	if !limited {
		if stored, err := loadWatch(ctx, d.db, cid); err != nil {
			d.log.Errorf("read the room of channel %d: %v", cid, err)
			refused = denproto.VoiceFailed
		} else {
			refused = d.mayChangeWatchLocked(c, stored.staff)
		}
	}
	r.mu.Unlock()
	refuse := func(reason string) {
		sock.voice(denproto.EventWatchRefused, denproto.WatchRefused{ChannelID: denproto.FormatID(cid),
			What: denproto.EventWatchChannel, Reason: reason})
	}
	if refused != "" {
		refuse(refused)
		return
	}
	from, err := d.watchSource(ctx, req.ChannelID, sock.member, staff, roles)
	if err != nil {
		refuse(err.Error())
		return
	}
	videos, err := d.channelVideos(ctx, from, req.Days)
	if err != nil {
		d.log.Errorf("read the links of channel %s: %v", from.ID, err)
		refuse(denproto.VoiceFailed)
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	room := r.rooms[cid]
	if r.byMember[sock.member] != c || c.sock.Load() != sock || room == nil || room.watch.gone {
		return
	}
	if !d.visibleMask(from, sock.member, c.staff, c.roles) {
		refuse(denproto.VoiceNotFound)
		return
	}
	stored, err := loadWatch(ctx, d.db, cid)
	if err != nil {
		d.log.Errorf("read the room of channel %d: %v", cid, err)
		refuse(denproto.VoiceFailed)
		return
	}
	if reason := d.mayChangeWatchLocked(c, stored.staff); reason != "" {
		refuse(reason)
		return
	}
	queued := map[string]bool{}
	for _, e := range stored.queue {
		queued[e.video] = true
	}
	var adds []string
	left := 0
	for _, v := range videos {
		switch {
		case queued[v]:
		case len(stored.queue)+len(adds) >= denproto.MaxWatchQueue:
			left++
		default:
			adds = append(adds, v)
		}
	}
	if len(adds) > 0 {
		now := time.Now()
		first := len(stored.queue) == 0
		if first {
			stored.position = 0
			stored.counter++
		}
		if err := d.writeWatch(ctx, cid, &stored, func(tx *sql.Tx) error {
			return addVideos(ctx, tx, cid, c.member, &stored, adds)
		}); err != nil {
			d.log.Errorf("add a channel's links to the room of channel %d: %v", cid, err)
			refuse(denproto.VoiceFailed)
			return
		}
		if first {
			room.watch.moved(hasViewer(room), now)
		}
	}
	sock.voice(denproto.EventWatchAdded, denproto.WatchAdded{ChannelID: denproto.FormatID(cid), Added: len(adds), Left: left})
	if len(adds) > 0 {
		d.publishWatchLocked(ctx, room, cid, &stored, nil, "")
		d.log.Infof("Member %d added %d of a channel's links to the room of channel %d", c.member, len(adds), cid)
	}
}

// errWatchSource says why a channel's links can't go to a room: the
// member can't see it, or it's no text channel, a DM among them, whose
// messages the den can't read.
type errWatchSource string

func (e errWatchSource) Error() string { return string(e) }

// watchSource returns the text channel whose links a member asked for,
// read with the call's staff and roles.
func (d *Den) watchSource(ctx context.Context, id string, member int64, staff bool, roles uint64) (denproto.Channel, error) {
	cid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Channel{}, errWatchSource(denproto.VoiceNotFound)
	}
	c, err := d.channel(ctx, d.db, cid)
	if errors.Is(err, errChannelNotFound) || err == nil && !d.visibleMask(c, member, staff, roles) {
		return c, errWatchSource(denproto.VoiceNotFound)
	}
	if err != nil {
		d.log.Errorf("read channel %d for a room: %v", cid, err)
		return c, errWatchSource(denproto.VoiceFailed)
	}
	if c.Kind != denproto.KindText {
		return c, errWatchSource(denproto.VoiceForbidden)
	}
	return c, nil
}

// channelVideos lists the videos of a text channel's newest messages of
// its past days, oldest first, each once.
func (d *Den) channelVideos(ctx context.Context, c denproto.Channel, days int) ([]string, error) {
	cid, err := denproto.ParseID(c.ID)
	if err != nil {
		return nil, err
	}
	since := d.now().Add(-time.Duration(days) * 24 * time.Hour).UnixMilli()
	rows, err := d.db.QueryContext(ctx, `SELECT id, created_at, text, key_id FROM den_messages WHERE channel_id = ?
		ORDER BY id DESC LIMIT ?`, cid, denproto.WatchScan)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var texts []string
	for rows.Next() {
		var id, at int64
		var sealed []byte
		var key sql.NullInt64
		if err := rows.Scan(&id, &at, &sealed, &key); err != nil {
			return nil, err
		}
		if at < since || key.Valid {
			continue
		}
		text, err := d.v.Open(sealed, textAD(id))
		if err != nil {
			return nil, err
		}
		texts = append(texts, string(text))
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []string
	seen := map[string]bool{}
	for _, text := range slices.Backward(texts) {
		for _, v := range denproto.VideosIn(text) {
			if !seen[v] {
				seen[v] = true
				out = append(out, v)
			}
		}
	}
	return out, nil
}
