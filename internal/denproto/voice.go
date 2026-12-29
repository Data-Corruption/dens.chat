package denproto

import (
	"errors"
	"fmt"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/pion/sdp/v3"
)

// Client frames and den events for calls. All are ephemeral.
const (
	EventVoiceJoin   = "voice.join"   // a client frame
	EventVoiceAnswer = "voice.answer" // a client frame
	EventVoiceMute   = "voice.mute"   // a client frame
	EventVoiceLeave  = "voice.leave"  // a client frame
	EventVoiceOffer  = "voice.offer"
	EventVoiceEnded  = "voice.ended"
	EventVoiceState  = "voice.state"
	// A client asks for an ICE restart, and the den says it took a
	// held call back.
	EventVoiceRestart = "voice.restart" // a client frame
	EventVoiceResumed = "voice.resumed"
	// A member shares their screen, or watches another's, and
	// the den refuses either.
	EventVoiceShare   = "voice.share" // a client frame
	EventVoiceWatch   = "voice.watch" // a client frame
	EventVoiceRefused = "voice.refused"
	// A member holds push to talk, or lets go, and the den tells
	// the call's members who holds it.
	EventVoiceTalk    = "voice.talk" // a client frame
	EventVoiceTalking = "voice.talking"
	// A member plays one of the den's sounds in their call, and
	// the den tells the call's members whose sound plays.
	EventVoiceSound    = "voice.sound" // a client frame
	EventVoiceSounding = "voice.sounding"
	// Staff moved the member to another voice channel's call,
	// which their page joins.
	EventVoiceMove = "voice.move"
)

// MaxSDP bounds an offer or an answer, in bytes.
const MaxSDP = 32 << 10

// MaxWatching is how many shares a member watches at once.
const MaxWatching = 4

// CallLimits are a den's limits for calls and screen shares, which its
// owner sets: members in one call and in calls across the den,
// members sharing at once and watching one share, and a share's bitrate in
// bits a second, its size as the height of a 16:9 picture, whose pixels it
// may have in any shape, and its frame rate.
type CallLimits struct {
	Members      int `json:"members"`
	Callers      int `json:"callers"`
	Shares       int `json:"shares"`
	ShareViewers int `json:"share_viewers"`
	ShareBitrate int `json:"share_bitrate"`
	ShareHeight  int `json:"share_height"`
	ShareFPS     int `json:"share_fps"`
}

// DefaultCallLimits are a new den's.
var DefaultCallLimits = CallLimits{Members: 15, Callers: 30, Shares: 1, ShareViewers: 8,
	ShareBitrate: 2_000_000, ShareHeight: 1080, ShareFPS: 30}

// The ranges an owner sets the limits in. A call holds at most
// MaxCallMembers so that its offers fit in MaxSDP.
const (
	MaxCallMembers  = 30
	MaxDenCallers   = 100
	MaxShares       = 10
	MinShareBitrate = 250_000
	MaxShareBitrate = 50_000_000
	MinShareFPS     = 5
	MaxShareFPS     = 60
)

// ShareHeights are the sizes a share may have.
var ShareHeights = []int{720, 1080, 1440, 2160}

// CheckCallLimits checks limits an owner sets, or a den sends.
func CheckCallLimits(l CallLimits) error {
	switch {
	case l.Members < 2 || l.Members > MaxCallMembers:
		return fmt.Errorf("a call holds 2 to %d members", MaxCallMembers)
	case l.Callers < 2 || l.Callers > MaxDenCallers:
		return fmt.Errorf("calls across the den hold 2 to %d members", MaxDenCallers)
	case l.Shares < 0 || l.Shares > MaxShares:
		return fmt.Errorf("0 to %d members may share at once", MaxShares)
	case l.ShareViewers < 1 || l.ShareViewers > MaxCallMembers-1:
		return fmt.Errorf("1 to %d members may watch a share", MaxCallMembers-1)
	case l.ShareBitrate < MinShareBitrate || l.ShareBitrate > MaxShareBitrate:
		return fmt.Errorf("a share's bitrate is %d kbps to %d Mbps", MinShareBitrate/1000, MaxShareBitrate/1_000_000)
	case !slices.Contains(ShareHeights, l.ShareHeight):
		return errors.New("a share's size is 720p, 1080p, 1440p or 2160p")
	case l.ShareFPS < MinShareFPS || l.ShareFPS > MaxShareFPS:
		return fmt.Errorf("a share's frame rate is %d to %d", MinShareFPS, MaxShareFPS)
	}
	return nil
}

// A voice channel's bitrate, in bits a second: what its call's Opus
// may send, which staff set.
const (
	DefaultVoiceBitrate = 96_000
	MinVoiceBitrate     = 16_000
	MaxVoiceBitrate     = 128_000
	VoiceBitrateStep    = 8_000
)

// CheckVoiceBitrate checks a voice channel's bitrate.
func CheckVoiceBitrate(b int) error {
	if b < MinVoiceBitrate || b > MaxVoiceBitrate || b%VoiceBitrateStep != 0 {
		return fmt.Errorf("a voice channel's bitrate is %d to %d kbps, in steps of %d", MinVoiceBitrate/1000, MaxVoiceBitrate/1000, VoiceBitrateStep/1000)
	}
	return nil
}

// How long the den holds a call whose socket closed, for the member's
// device to take back, and how long it remembers why a held call
// ended, for that device's resume.
const (
	CallHold          = 30 * time.Second
	CallEndRemembered = 10 * time.Minute
)

// Reasons a call ends, in voice.ended.
const (
	VoiceMoved       = "moved"     // the member joined another call, or this one elsewhere
	VoiceNotFound    = "not_found" // no voice channel the member can see has that ID
	VoiceFull        = "full"
	VoiceRateLimited = "rate_limited"
	VoiceForbidden   = "forbidden" // the member can no longer see the channel
	VoiceDeleted     = "deleted"   // the channel was deleted
	VoiceFailed      = "failed"    // the connection didn't come up, or broke
	// VoiceDisconnectedByStaff is staff ending a member's call.
	VoiceDisconnectedByStaff = "disconnected_by_staff"
)

// VoiceJoin starts a call, or with Resume takes back the call the den holds
// for this device. Sealed says the member's page seals what it sends,
// frame by frame, under keys their Dens makes and seals to the call's
// other members: a den that seals calls takes no join without it. The
// marks are VoiceMute's, from the start.
type VoiceJoin struct {
	ChannelID string `json:"channel_id"`
	Muted     bool   `json:"muted,omitempty"`
	Deafened  bool   `json:"deafened,omitempty"`
	Away      bool   `json:"away,omitempty"`
	Resume    bool   `json:"resume,omitempty"`
	Sealed    bool   `json:"sealed,omitempty"`
	// Repeats says the client reads a room whose queue holds a video more
	// than once. One up to v1.24.0 says nothing, and drops such a room.
	Repeats bool `json:"repeats,omitempty"`
}

// VoiceResumed says the den moved a held call to this socket.
type VoiceResumed struct {
	ChannelID string `json:"channel_id"`
}

// VoiceShare starts the member's screen share, with its sound if Sound, or
// with On false ends it.
type VoiceShare struct {
	On    bool `json:"on"`
	Sound bool `json:"sound,omitempty"`
}

// VoiceWatch watches the share of another member of the call, or with On
// false stops.
type VoiceWatch struct {
	MemberID string `json:"member_id"`
	On       bool   `json:"on"`
}

// What a refusal refuses, and why. A sound is refused as off with the
// soundboard off, as staff muted, as not found for a sound
// the den no longer has, or for one of its own reasons.
const (
	RefusedShare = "share"
	RefusedWatch = "watch"
	RefusedSound = "sound"

	RefusedOff        = "off"         // the den allows no shares, or has the soundboard off
	RefusedFull       = "full"        // as many share as the den allows, or watch that share, or the member watches MaxWatching
	RefusedStaffMuted = "staff_muted" // staff muted the member
	RefusedNotSharing = "not_sharing" // that member isn't sharing in this call
	RefusedPlaying    = "playing"     // a sound plays in the call
	RefusedWait       = "wait"        // the member's wait after their last sound hasn't passed
)

// VoiceRefused says the den refused a share, a watch or a sound, which
// leaves the call as it was. MemberID names the share a watch asked
// for, and SoundID the sound asked for.
type VoiceRefused struct {
	ChannelID string `json:"channel_id"`
	What      string `json:"what"`
	MemberID  string `json:"member_id,omitempty"`
	SoundID   string `json:"sound_id,omitempty"`
	Reason    string `json:"reason"`
}

// VoiceTalk says the member holds push to talk, or let go of it.
type VoiceTalk struct {
	On bool `json:"on"`
}

// VoiceTalking lists the members of a call who hold push to talk, in the
// order they joined, for the call's members alone. Each replaces the
// last.
type VoiceTalking struct {
	ChannelID string   `json:"channel_id"`
	Members   []string `json:"members"`
}

// TalksPerSecond is how often the den lights a member's push-to-talk ring
// at most; a release always puts it out.
const TalksPerSecond = 5

// VoiceSound plays one of the den's sounds in the member's call.
type VoiceSound struct {
	SoundID string `json:"sound_id"`
}

// VoiceSounding names the member whose sound plays in a call, or none, for
// the call's members alone. Each replaces the last.
type VoiceSounding struct {
	ChannelID string `json:"channel_id"`
	MemberID  string `json:"member_id,omitempty"`
}

// VoiceMuteRequest is staff muting a member in calls, or lifting it.
type VoiceMuteRequest struct {
	Muted bool `json:"muted"`
}

// MoveRequest is staff moving a member in a call to another voice
// channel's.
type MoveRequest struct {
	ChannelID string `json:"channel_id"`
}

// VoiceMove tells the socket holding a member's call in ChannelID that
// staff moved them to To, which their page joins as if they'd picked it.
// That join doesn't count toward their limit on joining.
type VoiceMove struct {
	ChannelID string `json:"channel_id"`
	To        string `json:"to"`
}

// Refusals of a move: the member's call is held while its socket
// is away, so nothing can tell their page; or the call they'd move to holds
// as many members as the den allows.
const (
	CodeCallHeld = "call_held"
	CodeCallFull = "call_full"
)

type VoiceAnswer struct {
	Version int    `json:"version"`
	SDP     string `json:"sdp"`
}

// VoiceMute sets the member's own marks in their call: muted; deafened,
// which says they hear nothing of it either; and away, which the den takes
// only with muted.
type VoiceMute struct {
	Muted    bool `json:"muted"`
	Deafened bool `json:"deafened,omitempty"`
	Away     bool `json:"away,omitempty"`
}

// VoiceOffer is the den's offer for a call. Its SDP carries no
// candidates: the client writes the den's, at UDPPort and TCPPort.
type VoiceOffer struct {
	ChannelID string `json:"channel_id"`
	Version   int    `json:"version"`
	SDP       string `json:"sdp"`
	UDPPort   int    `json:"udp_port"`
	TCPPort   int    `json:"tcp_port"`
}

type VoiceEnded struct {
	ChannelID string `json:"channel_id"`
	Reason    string `json:"reason"`
}

// Call is who is in a voice channel's call, in the order they joined.
// ElapsedMS is how long it has gone on since its first member joined,
// held calls counting, and RecordMS its channel's longest call as it
// began, 0 for none. A den older than v1.13.0 sends neither, and its
// calls show no length.
type Call struct {
	ChannelID string       `json:"channel_id"`
	Members   []CallMember `json:"members"`
	ElapsedMS *int64       `json:"elapsed_ms,omitempty"`
	RecordMS  int64        `json:"record_ms,omitempty"`
}

// MaxCallMS bounds a call's length and a record as a client takes them:
// a hundred years, past which it's a den's mistake.
const MaxCallMS = int64(100 * 365 * 24 * time.Hour / time.Millisecond)

// CallRecord is a voice channel's longest call, in milliseconds, 0 for
// none, which staff read and reset.
type CallRecord struct {
	RecordMS int64 `json:"record_ms"`
}

// CallMember is one member of a call: Muted, Deafened and Away are their
// own marks, and StaffMuted staff's, which the den enforces. Sharing says
// they share their screen, Sound that the share has sound, and Watching
// lists the members whose shares they watch.
type CallMember struct {
	ID         string   `json:"id"`
	Muted      bool     `json:"muted,omitempty"`
	Deafened   bool     `json:"deafened,omitempty"`
	Away       bool     `json:"away,omitempty"`
	StaffMuted bool     `json:"staff_muted,omitempty"`
	Sharing    bool     `json:"sharing,omitempty"`
	Sound      bool     `json:"sound,omitempty"`
	Watching   []string `json:"watching,omitempty"`
}

// VoiceState gives the members of each call that changed. Full replaces
// every call the client held.
type VoiceState struct {
	Calls []Call `json:"calls"`
	Full  bool   `json:"full,omitempty"`
}

// ScreenStream names the stream a member's share reaches those who watch
// it in, as "screen-<member ID>", which the page reads.
func ScreenStream(member string) string { return "screen-" + member }

// SoundboardStream names the stream the den's sounds reach the members of
// a call in, which the page reads.
const SoundboardStream = "soundboard"

// StripCandidates takes every candidate out of an SDP, and puts the
// unspecified address in its connection (c=), RTCP (a=rtcp:) and origin
// (o=) lines. Neither side sends an address: the den answers checks from
// wherever they come, and the client writes the den's candidates itself. A
// browser's first answer has 0.0.0.0 in those lines, but each answer after
// it has gathered names its default candidate in the c= line, often the
// computer's address on its local network.
func StripCandidates(s string) string {
	lines := strings.Split(s, "\r\n")
	kept := lines[:0]
	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "a=candidate:") || line == "a=end-of-candidates":
			continue
		case strings.HasPrefix(line, "c="):
			line = "c=" + unspecified(line[len("c="):])
		case strings.HasPrefix(line, "a=rtcp:"):
			if port, addr, ok := strings.Cut(line[len("a=rtcp:"):], " "); ok {
				line = "a=rtcp:" + port + " " + unspecified(addr)
			}
		case strings.HasPrefix(line, "o="):
			// The username, session ID and version, then the address.
			if f := strings.Fields(line[len("o="):]); len(f) >= 3 {
				line = "o=" + strings.Join(f[:3], " ") + " " + unspecified(strings.Join(f[3:], " "))
			}
		}
		kept = append(kept, line)
	}
	return strings.Join(kept, "\r\n")
}

// unspecified gives an SDP address, as "IN IP4 192.0.2.5", as the
// unspecified address of its type.
func unspecified(addr string) string {
	if f := strings.Fields(addr); len(f) >= 2 && f[1] == "IP6" {
		return "IN IP6 ::"
	}
	return "IN IP4 0.0.0.0"
}

// The codecs an offer may carry: Opus for audio, and for video VP9, which
// dens offer, or AV1, which a later den may. A browser decodes what
// a den forwards from other members, so it's kept to these.
var offerCodecs = map[string][]string{"audio": {"opus"}, "video": {"vp9", "av1"}}

// CheckOffer checks an offer from a den before a browser sees it: within
// MaxSDP, audio and video only, and only in the codecs dens use.
func CheckOffer(s string) error {
	if len(s) > MaxSDP {
		return fmt.Errorf("the offer is larger than %d bytes", MaxSDP)
	}
	var d sdp.SessionDescription
	if err := d.UnmarshalString(s); err != nil {
		return fmt.Errorf("the offer is malformed: %w", err)
	}
	if len(d.MediaDescriptions) == 0 {
		return errors.New("the offer has no media")
	}
	for _, m := range d.MediaDescriptions {
		allowed, ok := offerCodecs[m.MediaName.Media]
		if !ok {
			return fmt.Errorf("the offer has %q media; calls carry audio and video only", m.MediaName.Media)
		}
		// Every format the section names must be mapped to an allowed
		// codec: a browser would read a well-known payload type that isn't
		// mapped as a codec of its own.
		mapped := map[string]bool{}
		for _, a := range m.Attributes {
			if a.Key != "rtpmap" {
				continue
			}
			pt, codec, _ := strings.Cut(a.Value, " ")
			name, _, _ := strings.Cut(codec, "/")
			if !slices.Contains(allowed, strings.ToLower(name)) {
				return fmt.Errorf("the offer has %s in %s; calls carry %s", name, m.MediaName.Media, strings.Join(allowed, " or "))
			}
			mapped[pt] = true
		}
		for _, f := range m.MediaName.Formats {
			if !mapped[f] {
				return fmt.Errorf("the offer has a %s format with no codec named", m.MediaName.Media)
			}
		}
	}
	return nil
}

// Candidate priorities: UDP before the TCP fallback, and within each, the
// addresses in the order given.
const (
	udpPriority = 2130706431
	tcpPriority = 1671430143
)

// AddCandidates writes the den's candidates into an offer that has none:
// each address, at udpPort over UDP and tcpPort over TCP. They go in the
// first media section, whose transport the bundle shares.
func AddCandidates(s string, addrs []netip.Addr, udpPort, tcpPort int) (string, error) {
	if len(addrs) == 0 {
		return "", errors.New("no address to reach the den at")
	}
	if udpPort < 1 || udpPort > 65535 || tcpPort < 1 || tcpPort > 65535 {
		return "", errors.New("the den gave media ports out of range")
	}
	var cands []string
	for i, a := range addrs {
		ip := a.Unmap().WithZone("").String()
		cands = append(cands, fmt.Sprintf("a=candidate:%d 1 udp %d %s %d typ host", 2*i+1, udpPriority-i, ip, udpPort))
	}
	for i, a := range addrs {
		ip := a.Unmap().WithZone("").String()
		cands = append(cands, fmt.Sprintf("a=candidate:%d 1 tcp %d %s %d typ host tcptype passive", 2*i+2, tcpPriority-i, ip, tcpPort))
	}
	cands = append(cands, "a=end-of-candidates")
	lines := strings.Split(s, "\r\n")
	first := -1
	for i, line := range lines {
		if strings.HasPrefix(line, "m=") {
			if first >= 0 {
				return insertAt(lines, i, cands), nil
			}
			first = i
		}
	}
	if first < 0 {
		return "", errors.New("the offer has no media")
	}
	// The first section is the last: its lines end where the SDP's
	// trailing line break leaves an empty one.
	end := len(lines)
	if end > 0 && lines[end-1] == "" {
		end--
	}
	return insertAt(lines, end, cands), nil
}

func insertAt(lines []string, at int, more []string) string {
	out := make([]string, 0, len(lines)+len(more))
	out = append(out, lines[:at]...)
	out = append(out, more...)
	out = append(out, lines[at:]...)
	return strings.Join(out, "\r\n")
}
