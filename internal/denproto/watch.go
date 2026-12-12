package denproto

import (
	"encoding/json"
	"errors"
	"fmt"
)

// Watch together: each voice channel's room, a queue of YouTube videos
// whose first is the one playing, which the den keeps and orders for its
// call's members. Its frames and events go between the den and the sockets
// that hold the call's members' calls alone, and are ephemeral.
const (
	// A member opens the room, or closes it, which the den tells the
	// call's members of as its viewers.
	EventWatchOpen = "watch.open" // a client frame
	// A play or a pause, a seek, a next and an end each name the counter
	// they were made against, and the den drops one made against an older
	// state. Unplayable says YouTube refused the first video in the
	// member's player; the den passes it over once every viewer has said
	// so at that counter.
	EventWatchPlay       = "watch.play"       // a client frame
	EventWatchSeek       = "watch.seek"       // a client frame
	EventWatchNext       = "watch.next"       // a client frame
	EventWatchEnded      = "watch.ended"      // a client frame
	EventWatchUnplayable = "watch.unplayable" // a client frame
	// The queue's changes name its entries, so they always apply.
	EventWatchAdd    = "watch.add"    // a client frame
	EventWatchRemove = "watch.remove" // a client frame
	EventWatchMove   = "watch.move"   // a client frame
	EventWatchClear  = "watch.clear"  // a client frame
	// Staff have staff alone change the room, or everyone in the call.
	EventWatchStaff = "watch.staff" // a client frame
	// A member adds the YouTube links of a text channel's past days, and
	// the den says to them alone how many it added and left.
	EventWatchChannel = "watch.channel" // a client frame
	EventWatchAdded   = "watch.added"
	// The room as it stands, and the den refusing a member's change.
	EventWatchState   = "watch.state"
	EventWatchRefused = "watch.refused"
)

// watchFrames are the client frames of a room, which ParseWatchFrame reads.
var watchFrames = map[string]func() any{
	EventWatchOpen:       func() any { return &WatchOpen{} },
	EventWatchPlay:       func() any { return &WatchPlay{} },
	EventWatchSeek:       func() any { return &WatchSeek{} },
	EventWatchNext:       func() any { return &WatchCounter{} },
	EventWatchEnded:      func() any { return &WatchCounter{} },
	EventWatchUnplayable: func() any { return &WatchCounter{} },
	EventWatchAdd:        func() any { return &WatchAdd{} },
	EventWatchRemove:     func() any { return &WatchEntryRef{} },
	EventWatchMove:       func() any { return &WatchMove{} },
	EventWatchClear:      func() any { return &struct{}{} },
	EventWatchStaff:      func() any { return &WatchStaff{} },
	EventWatchChannel:    func() any { return &WatchChannel{} },
}

// WatchFrame says whether t is one of a room's client frames.
func WatchFrame(t string) bool {
	_, ok := watchFrames[t]
	return ok
}

const (
	// MaxWatchQueue is how many videos a room's queue holds, each once.
	MaxWatchQueue = 100
	// MaxWatchPosition bounds a position, in milliseconds: ten million
	// seconds, past any video's length. A live stream's position, which
	// counts from its start, means nothing to the den, which holds it here
	// as it holds any.
	MaxWatchPosition = 10_000_000 * 1000
	// WatchScan is how many of a text channel's newest messages of the
	// days asked for the den reads for their YouTube links.
	WatchScan = 2000
)

// WatchDays are the spans a channel's links are added from: its past day
// or its past week.
var WatchDays = []int{1, 7}

// WatchOpen opens the room, or with Open false closes it.
type WatchOpen struct {
	Open bool `json:"open"`
}

// WatchPlay plays the first video, or with Playing false pauses it,
// where the den's own count has it: it carries no position, so one that
// changes nothing is told exactly.
type WatchPlay struct {
	Counter int64 `json:"counter"`
	Playing bool  `json:"playing"`
}

// WatchSeek puts the first video at PositionMS.
type WatchSeek struct {
	Counter    int64 `json:"counter"`
	PositionMS int64 `json:"position_ms"`
}

// WatchCounter is a next, an end or an unplayable, made against Counter.
type WatchCounter struct {
	Counter int64 `json:"counter"`
}

// WatchAdd adds a video to the queue's end, by its ID.
type WatchAdd struct {
	Video string `json:"video"`
}

// WatchEntryRef removes an entry from the queue.
type WatchEntryRef struct {
	Entry string `json:"entry"`
}

// WatchMove puts an entry before another, or last with Before "".
type WatchMove struct {
	Entry  string `json:"entry"`
	Before string `json:"before,omitempty"`
}

// WatchStaff has staff alone change the room, or with On false everyone
// in the call.
type WatchStaff struct {
	On bool `json:"on"`
}

// WatchChannel adds the YouTube links of a text channel's past Days, one
// of WatchDays, oldest first, until the queue is full.
type WatchChannel struct {
	ChannelID string `json:"channel_id"`
	Days      int    `json:"days"`
}

// WatchAdded says how many of a text channel's links a WatchChannel added
// to the room, and how many it left for want of room. ChannelID is the
// room's, the call's voice channel, as every room event's is.
type WatchAdded struct {
	ChannelID string `json:"channel_id"`
	Added     int    `json:"added"`
	Left      int    `json:"left"`
}

// WatchEntry is a video in the queue: the entry's ID, which the den never
// gives twice, the video's, and who added it.
type WatchEntry struct {
	ID    string `json:"id"`
	Video string `json:"video"`
	By    string `json:"by"`
}

// WatchState is a voice channel's room as it stands at the sending: the
// queue, whose first video is the one playing, whether it plays, where it
// stands, and the counter its next change names. StaffControls says staff
// alone change it; Viewers are the call's members who have it open; and
// Passed names a video YouTube refused every viewer, in the state that
// passed it over alone. Each replaces the last.
type WatchState struct {
	ChannelID     string       `json:"channel_id"`
	Counter       int64        `json:"counter"`
	Playing       bool         `json:"playing,omitempty"`
	PositionMS    int64        `json:"position_ms"`
	StaffControls bool         `json:"staff_controls,omitempty"`
	Queue         []WatchEntry `json:"queue"`
	Viewers       []string     `json:"viewers"`
	Passed        string       `json:"passed,omitempty"`
}

// Why the den refused a member's change of the room.
const (
	RefusedStaffControls = "staff_controls" // staff alone change the room
	RefusedQueued        = "queued"         // the video is in the queue already
	// RefusedFull, RefusedStaffMuted, VoiceNotFound, VoiceForbidden and
	// VoiceRateLimited serve as a call's do.
)

// WatchRefused says the den refused a member's change of the room, What
// the frame's name; a change made against an older state is dropped
// unanswered, since its page hears the newer one.
type WatchRefused struct {
	ChannelID string `json:"channel_id"`
	What      string `json:"what"`
	Reason    string `json:"reason"`
}

// ParseWatchFrame reads a room's client frame of type t, and checks it.
// Fields it doesn't know are ignored, as the protocol requires.
func ParseWatchFrame(t string, raw []byte) (any, error) {
	newFrame, ok := watchFrames[t]
	if !ok {
		return nil, fmt.Errorf("%q isn't a room's frame", t)
	}
	v := newFrame()
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	if err := json.Unmarshal(raw, v); err != nil {
		return nil, fmt.Errorf("a malformed %s: %w", t, err)
	}
	if err := checkWatchFrame(v); err != nil {
		return nil, fmt.Errorf("a malformed %s: %w", t, err)
	}
	return v, nil
}

func checkWatchFrame(v any) error {
	counter := func(c int64) error {
		if c < 0 {
			return errors.New("a counter below 0")
		}
		return nil
	}
	switch f := v.(type) {
	case *WatchPlay:
		return counter(f.Counter)
	case *WatchSeek:
		if f.PositionMS < 0 || f.PositionMS > MaxWatchPosition {
			return errors.New("a position out of bounds")
		}
		return counter(f.Counter)
	case *WatchCounter:
		return counter(f.Counter)
	case *WatchAdd:
		if !VideoID(f.Video) {
			return errors.New("not a video's ID")
		}
	case *WatchEntryRef:
		if _, err := ParseID(f.Entry); err != nil {
			return err
		}
	case *WatchMove:
		if _, err := ParseID(f.Entry); err != nil {
			return err
		}
		if f.Before != "" {
			if _, err := ParseID(f.Before); err != nil {
				return err
			}
			if f.Before == f.Entry {
				return errors.New("an entry before itself")
			}
		}
	case *WatchChannel:
		if _, err := ParseID(f.ChannelID); err != nil {
			return err
		}
		if f.Days != WatchDays[0] && f.Days != WatchDays[1] {
			return errors.New("days other than a day or a week")
		}
	}
	return nil
}

// CheckWatchState checks a room as a den sends it, before a page sees it.
func CheckWatchState(s WatchState) error {
	if _, err := ParseID(s.ChannelID); err != nil {
		return fmt.Errorf("the room's channel: %w", err)
	}
	if s.Counter < 0 {
		return errors.New("a counter below 0")
	}
	if s.PositionMS < 0 || s.PositionMS > MaxWatchPosition {
		return errors.New("a position out of bounds")
	}
	if len(s.Queue) > MaxWatchQueue {
		return fmt.Errorf("a queue past %d", MaxWatchQueue)
	}
	ids, videos := map[string]bool{}, map[string]bool{}
	for _, e := range s.Queue {
		if _, err := ParseID(e.ID); err != nil || ids[e.ID] {
			return errors.New("an entry's ID that isn't one, or is there twice")
		}
		if !VideoID(e.Video) || videos[e.Video] {
			return errors.New("a video's ID that isn't one, or is there twice")
		}
		if _, err := ParseID(e.By); err != nil {
			return errors.New("an entry by no member")
		}
		ids[e.ID], videos[e.Video] = true, true
	}
	if len(s.Viewers) > MaxCallMembers {
		return fmt.Errorf("viewers past %d", MaxCallMembers)
	}
	viewers := map[string]bool{}
	for _, id := range s.Viewers {
		if _, err := ParseID(id); err != nil || viewers[id] {
			return errors.New("a viewer who isn't a member, or is there twice")
		}
		viewers[id] = true
	}
	if s.Passed != "" && !VideoID(s.Passed) {
		return errors.New("a passed video's ID that isn't one")
	}
	if s.Playing && len(s.Queue) == 0 {
		return errors.New("an empty room playing")
	}
	return nil
}

// CleanWatchRefused checks a den's refusal of a member's change, and calls
// a reason the page doesn't know a failure.
func CleanWatchRefused(r WatchRefused) (WatchRefused, error) {
	if _, err := ParseID(r.ChannelID); err != nil {
		return r, fmt.Errorf("the refusal's channel: %w", err)
	}
	if !WatchFrame(r.What) {
		return r, fmt.Errorf("a refusal of %q", r.What)
	}
	switch r.Reason {
	case RefusedStaffControls, RefusedQueued, RefusedFull, RefusedStaffMuted, VoiceNotFound, VoiceForbidden, VoiceRateLimited:
	default:
		r.Reason = VoiceFailed
	}
	return r, nil
}

// CheckWatchAdded checks a den's count of a channel's links added.
func CheckWatchAdded(a WatchAdded) error {
	if _, err := ParseID(a.ChannelID); err != nil {
		return fmt.Errorf("the count's channel: %w", err)
	}
	if a.Added < 0 || a.Left < 0 || a.Added > MaxWatchQueue || a.Left > 1<<20 {
		return errors.New("a count out of bounds")
	}
	return nil
}
