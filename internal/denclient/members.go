package denclient

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// gone reports whether a den no longer accepts this device: it was removed,
// left, or had its key revoked.
func gone(c *conn) bool {
	st := c.status().State
	return st == StateRemoved || st == StateRevoked
}

// Profile returns a member of a den with their bio, and the badges they
// earned whose events this member sees: those they hid on this
// member's own profile alone, marked.
func (m *Manager) Profile(ctx context.Context, denID, memberID string) (denproto.MemberProfile, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.MemberProfile{}, err
	}
	if err := checkID("member", memberID); err != nil {
		return denproto.MemberProfile{}, err
	}
	var p denproto.MemberProfile
	if err := c.call(ctx, http.MethodGet, "/api/members/"+memberID, nil, &p); err != nil {
		return denproto.MemberProfile{}, err
	}
	member, ok := cleanMember(p.Member)
	if !ok || member.ID != memberID || !cleanBadges(p.Badges, memberID == c.memberID()) {
		return denproto.MemberProfile{}, errors.New("the den's answer is malformed")
	}
	p.Member = member
	if p.Badges == nil {
		p.Badges = []denproto.MemberBadge{}
	}
	return p, nil
}

// cleanBadges checks the badges a den's answer gives a profile: as many as
// one carries, each once, and hidden ones on the member's own alone.
func cleanBadges(badges []denproto.MemberBadge, own bool) bool {
	if len(badges) > denproto.MaxProfileBadges {
		return false
	}
	seen := map[string]bool{}
	for _, b := range badges {
		if denproto.CheckMemberBadge(b) != nil || seen[b.EventID] || b.Hidden && !own {
			return false
		}
		seen[b.EventID] = true
	}
	return true
}

// SetBadgeHidden hides a badge this member earned from their profile card
// in a den, or shows it again.
func (m *Manager) SetBadgeHidden(ctx context.Context, denID, eventID string, hidden bool) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("event", eventID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodPut, "/api/me/badges/"+eventID, denproto.BadgeHiddenRequest{Hidden: hidden}, nil)
}

// UpdateProfile changes this member's display name, bio or pictures in a
// den, or their name's style there.
func (m *Manager) UpdateProfile(ctx context.Context, denID string, req denproto.ProfileRequest) (denproto.Member, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Member{}, err
	}
	if req.DisplayName != nil {
		name, err := denproto.CleanName(*req.DisplayName, denproto.MaxNameRunes)
		if err != nil {
			return denproto.Member{}, inputError(fmt.Errorf("display name: %w", err))
		}
		req.DisplayName = &name
	}
	if req.Bio != nil {
		if err := denproto.CheckBio(*req.Bio); err != nil {
			return denproto.Member{}, inputError(err)
		}
	}
	if req.NameStyle != nil {
		if err := denproto.CheckNameStyle(*req.NameStyle); err != nil {
			return denproto.Member{}, inputError(err)
		}
	}
	for _, pic := range []*string{req.Avatar, req.Banner} {
		if pic != nil && *pic != "" {
			if err := checkID("upload", *pic); err != nil {
				return denproto.Member{}, err
			}
		}
	}
	var member denproto.Member
	if err := c.call(ctx, http.MethodPatch, "/api/me", req, &member); err != nil {
		return denproto.Member{}, err
	}
	member, ok := cleanMember(member)
	if !ok {
		return denproto.Member{}, errors.New("the den's answer is malformed")
	}
	return member, nil
}

// SetStatus sets this member's status in a den until its end, or with
// none until they clear it, or clears it.
func (m *Manager) SetStatus(ctx context.Context, denID string, req denproto.StatusRequest) (denproto.Member, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Member{}, err
	}
	if req.Status != "" {
		if req.Status, err = denproto.CleanStatus(req.Status); err != nil {
			return denproto.Member{}, inputError(err)
		}
	}
	if req.Until < 0 || (req.Status == "" && req.Until != 0) {
		return denproto.Member{}, inputError(errors.New("a status ends after now, and only a status has an end"))
	}
	var member denproto.Member
	if err := c.call(ctx, http.MethodPut, "/api/me/status", req, &member); err != nil {
		return denproto.Member{}, err
	}
	member, ok := cleanMember(member)
	if !ok {
		return denproto.Member{}, errors.New("the den's answer is malformed")
	}
	return member, nil
}

// SetRole makes a member a moderator, or a member again.
func (m *Manager) SetRole(ctx context.Context, denID, memberID, role string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	if role != denproto.RoleMember && role != denproto.RoleModerator {
		return inputError(errors.New("a role is member or moderator"))
	}
	return c.call(ctx, http.MethodPatch, "/api/members/"+memberID, denproto.RoleRequest{Role: role}, nil)
}

// RemoveMember removes a member from a den, and with req.Ban keeps them out.
func (m *Manager) RemoveMember(ctx context.Context, denID, memberID string, req denproto.RemoveRequest) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	if !slices.Contains(denproto.DeleteWindows, req.DeleteMessages) {
		return inputError(errors.New("messages go back an hour, a day or a week"))
	}
	return c.call(ctx, http.MethodPost, "/api/members/"+memberID+"/remove", req, nil)
}

// DisconnectFromCall ends a member's call, as staff.
func (m *Manager) DisconnectFromCall(ctx context.Context, denID, memberID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodPost, "/api/members/"+memberID+"/disconnect", struct{}{}, nil)
}

// MoveMember moves a member's call to another voice channel, as staff:
// the den tells their page, which joins it.
func (m *Manager) MoveMember(ctx context.Context, denID, memberID, channelID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	if err := checkID("channel", channelID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodPost, "/api/members/"+memberID+"/move", denproto.MoveRequest{ChannelID: channelID}, nil)
}

// SetStaffMute mutes a member in calls, as staff, or lifts it.
func (m *Manager) SetStaffMute(ctx context.Context, denID, memberID string, muted bool) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodPost, "/api/members/"+memberID+"/voice-mute", denproto.VoiceMuteRequest{Muted: muted}, nil)
}

// AuditLog reads a page of a den's audit log, as staff, from before the
// line the page before ended at, or from the newest. Each line is checked
// as the protocol shapes it; a kind this Dens doesn't know passes, for the
// page to show in its own words.
func (m *Manager) AuditLog(ctx context.Context, denID, before string) (denproto.AuditLog, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.AuditLog{}, err
	}
	path := "/api/audit"
	if before != "" {
		if err := checkID("line", before); err != nil {
			return denproto.AuditLog{}, err
		}
		path += "?before=" + before
	}
	var log denproto.AuditLog
	if err := c.call(ctx, http.MethodGet, path, nil, &log); err != nil {
		return denproto.AuditLog{}, err
	}
	if len(log.Lines) > denproto.AuditPage || (log.Next != "" && !validID(log.Next)) {
		return denproto.AuditLog{}, errors.New("the den's answer is malformed")
	}
	for _, l := range log.Lines {
		if denproto.CheckAuditLine(l) != nil {
			return denproto.AuditLog{}, errors.New("the den's answer is malformed")
		}
	}
	if log.Lines == nil {
		log.Lines = []denproto.AuditLine{}
	}
	return log, nil
}

// MembersSeen reads when each member of a den was last seen, by day, as
// staff.
func (m *Manager) MembersSeen(ctx context.Context, denID string) ([]denproto.Seen, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	var list denproto.SeenList
	if err := c.call(ctx, http.MethodGet, "/api/members/seen", nil, &list); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, s := range list.Seen {
		if !validID(s.MemberID) || seen[s.MemberID] || s.Day < 0 || s.Day%denproto.SeenDay.Milliseconds() != 0 {
			return nil, errors.New("the den's answer is malformed")
		}
		seen[s.MemberID] = true
	}
	if list.Seen == nil {
		list.Seen = []denproto.Seen{}
	}
	return list.Seen, nil
}

// Bans lists a den's banned members.
func (m *Manager) Bans(ctx context.Context, denID string) ([]Ban, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	var list denproto.BanList
	if err := c.call(ctx, http.MethodGet, "/api/bans", nil, &list); err != nil {
		return nil, err
	}
	out := make([]Ban, 0, len(list.Bans))
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, b := range list.Bans {
		member, ok := cleanMember(b.Member)
		if !ok || b.BannedAt <= 0 || (b.BannedBy != "" && !validID(b.BannedBy)) {
			return nil, errors.New("the den's answer is malformed")
		}
		b.Member = member
		ban := Ban{Ban: b}
		if c.den != nil {
			ban.BannedByRole = c.den.members[b.BannedBy].Role
		}
		out = append(out, ban)
	}
	return out, nil
}

// Ban is a ban as the page shows it, with the role whoever placed it has
// now, as the client last heard: staff lift the bans of their rank or
// below.
type Ban struct {
	denproto.Ban
	BannedByRole string `json:"banned_by_role,omitempty"`
}

// Unban lifts a ban.
func (m *Manager) Unban(ctx context.Context, denID, memberID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("member", memberID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodDelete, "/api/bans/"+memberID, nil, nil)
}

// OpenDM returns the DM with another member of a den, starting it if need
// be.
func (m *Manager) OpenDM(ctx context.Context, denID, memberID string) (denproto.Channel, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Channel{}, err
	}
	if err := checkID("member", memberID); err != nil {
		return denproto.Channel{}, err
	}
	var ch denproto.Channel
	if err := c.call(ctx, http.MethodPost, "/api/dms", denproto.DMRequest{MemberID: memberID}, &ch); err != nil {
		return denproto.Channel{}, err
	}
	ch, ok := cleanChannel(ch)
	if !ok || ch.Kind != denproto.KindDM || !slices.Contains(ch.Members, memberID) {
		return denproto.Channel{}, errors.New("the den's answer is malformed")
	}
	if err := c.holdKind(ch.ID, ch.Kind); err != nil {
		return denproto.Channel{}, err
	}
	return ch, nil
}

// CloseDM takes a DM out of this member's list until it has a new message
// or is opened again.
func (m *Manager) CloseDM(ctx context.Context, denID, channelID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("channel", channelID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodPost, "/api/dms/"+channelID+"/close", nil, nil)
}

// SetExpiry sets how long a DM's messages stay after they're sent, for
// those sent from now on, or with 0 keeps them. The den says which times
// it takes.
func (m *Manager) SetExpiry(ctx context.Context, denID, channelID string, after int) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("channel", channelID); err != nil {
		return err
	}
	if after < 0 || after > denproto.MaxExpiresAfter {
		return inputError(errors.New("messages disappear at most four weeks after they're sent, or not at all"))
	}
	return c.call(ctx, http.MethodPut, "/api/dms/"+channelID+"/expiry", denproto.ExpiryRequest{ExpiresAfter: after}, nil)
}

// Leave takes this member out of a den and forgets it here.
func (m *Manager) Leave(ctx context.Context, denID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if c.own {
		return inputError(errors.New("the owner can't leave the den this computer hosts"))
	}
	if err := c.call(ctx, http.MethodPost, "/api/me/leave", nil, nil); err != nil {
		return err
	}
	return m.forgetForGood(ctx, c)
}

// forgetForGood forgets a den the member left or removed, and with it the
// accounts there they put together with others. Signing in again forgets
// a den too, and keeps those: its members are who they were.
func (m *Manager) forgetForGood(ctx context.Context, c *conn) error {
	return m.forgetDen(ctx, c, true)
}

// Forget deletes a den from this install without telling the den: one
// that no longer accepts this device, or one this computer can't reach,
// as when its server is gone for good, whoever the member is there.
// A den that answers is left with Leave, and the den this computer hosts
// goes only by moving it.
func (m *Manager) Forget(ctx context.Context, denID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	switch {
	case gone(c):
	case c.own:
		return inputError(errors.New("the owner can't leave the den this computer hosts"))
	case c.status().State == StateConnected:
		return inputError(errors.New("leave the den first"))
	}
	return m.forgetForGood(ctx, c)
}

// SetFocus records the channel a page shows in a den, "" for none, and
// tells the den the channels this install's pages show there, so typing
// reaches this member only where they're looking.
func (m *Manager) SetFocus(page, denID, channelID string) {
	if channelID != "" && !validID(channelID) {
		return
	}
	m.focusMu.Lock()
	pages := m.focus[page]
	if pages == nil {
		pages = map[string]string{}
		m.focus[page] = pages
	}
	if channelID == "" {
		delete(pages, denID)
	} else {
		pages[denID] = channelID
	}
	channels := m.denFocusLocked(denID)
	m.focusMu.Unlock()
	if c, err := m.find(denID); err == nil {
		c.setFocus(channels)
	}
}

// DropFocus forgets what a page showed, when it closes.
func (m *Manager) DropFocus(page string) {
	m.focusMu.Lock()
	dens := m.focus[page]
	delete(m.focus, page)
	update := map[string][]string{}
	for denID := range dens {
		update[denID] = m.denFocusLocked(denID)
	}
	m.focusMu.Unlock()
	for denID, channels := range update {
		if c, err := m.find(denID); err == nil {
			c.setFocus(channels)
		}
	}
}

// dropDenFocus forgets a forgotten den's focus.
func (m *Manager) dropDenFocus(denID string) {
	m.focusMu.Lock()
	defer m.focusMu.Unlock()
	for _, dens := range m.focus {
		delete(dens, denID)
	}
}

// denFocusLocked is the channels any page shows in a den, at most as many
// as the den accepts. The caller holds m.focusMu.
func (m *Manager) denFocusLocked(denID string) []string {
	var out []string
	for _, dens := range m.focus {
		if ch, ok := dens[denID]; ok && !slices.Contains(out, ch) {
			out = append(out, ch)
		}
	}
	slices.SortFunc(out, compareIDs)
	if len(out) > denproto.MaxFocus {
		out = out[:denproto.MaxFocus]
	}
	return out
}

// Typing tells a den this member is typing in a channel.
func (m *Manager) Typing(denID, channelID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("channel", channelID); err != nil {
		return err
	}
	c.typing(channelID)
	return nil
}
