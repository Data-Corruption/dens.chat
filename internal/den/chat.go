package den

import (
	"context"
	"database/sql"
	"net/http"
	"strconv"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// nonceWindow is how long a send's nonce makes a retry return the original.
const nonceWindow = 10 * time.Minute

// IsStaff reports whether a role sees staff-only channels.
func IsStaff(role string) bool { return role == denproto.RoleModerator || role == denproto.RoleOwner }

func textAD(id int64) []byte { return []byte("den_messages.text:" + strconv.FormatInt(id, 10)) }

// hasMessages reports whether a channel holds messages: text channels,
// DMs and notes do; voice channels don't.
func hasMessages(c denproto.Channel) bool {
	return c.Kind == denproto.KindText || isPrivate(c)
}

var (
	errChannelNotFound = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such channel")
	errMessageNotFound = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such message")
	errStaffOnly       = denproto.Errorf(http.StatusForbidden, denproto.CodeForbidden, "only moderators and the owner manage channels")
)

func invalid(format string, args ...any) error {
	return denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, format, args...)
}

type querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}
