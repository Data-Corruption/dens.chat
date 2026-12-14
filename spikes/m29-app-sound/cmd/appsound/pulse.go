//go:build linux

package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"time"

	"github.com/jfreymuth/pulse/proto"
	"golang.org/x/sys/unix"
)

// conn is a connection to the server, as internal/platform/host's
// pulseConnect makes it (its own socket, SO_PASSCRED, any cookie), but
// handing every message on: data packets to data, by stream, and the
// rest, events, to msgs, so the caller sees streams killed and moved and
// the subscription's events. The callback runs on the client's reader,
// which a request from it would deadlock, so it only hands things on.
type conn struct {
	c    *proto.Client
	nc   net.Conn
	msgs chan any
}

func connect(name string, data func(stream uint32, b []byte)) (*conn, error) {
	at := filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), "pulse", "native")
	if s := os.Getenv("PULSE_SERVER"); s != "" {
		at = s
		if len(at) > 5 && at[:5] == "unix:" {
			at = at[5:]
		}
	}
	nc, err := net.DialTimeout("unix", at, time.Second)
	if err != nil {
		return nil, err
	}
	if u, ok := nc.(*net.UnixConn); ok {
		if raw, err := u.SyscallConn(); err == nil {
			_ = raw.Control(func(fd uintptr) { _ = unix.SetsockoptInt(int(fd), unix.SOL_SOCKET, unix.SO_PASSCRED, 1) })
		}
	}
	k := &conn{nc: nc, msgs: make(chan any, 1024)}
	k.c = &proto.Client{Callback: func(msg any) {
		if p, ok := msg.(*proto.DataPacket); ok {
			if data != nil {
				data(p.StreamIndex, p.Data)
			}
			return
		}
		select {
		case k.msgs <- msg:
		default:
			fmt.Fprintln(os.Stderr, "dropped a server message")
		}
	}}
	k.c.SetTimeout(2 * time.Second)
	k.c.Open(nc)
	cookie, err := os.ReadFile(filepath.Join(os.Getenv("HOME"), ".config", "pulse", "cookie"))
	if err != nil {
		cookie = make([]byte, 256)
	}
	var auth proto.AuthReply
	if err := k.c.Request(&proto.Auth{Version: k.c.Version(), Cookie: cookie}, &auth); err != nil {
		nc.Close()
		return nil, fmt.Errorf("auth: %w", err)
	}
	k.c.SetVersion(auth.Version)
	if err := k.c.Request(&proto.SetClientName{Props: proto.PropList{
		"application.name": proto.PropListString(name),
	}}, &proto.SetClientNameReply{}); err != nil {
		nc.Close()
		return nil, fmt.Errorf("client name: %w", err)
	}
	return k, nil
}

func (k *conn) close() { k.nc.Close() }

// describe names a server message for the log.
func describe(msg any) string {
	switch m := msg.(type) {
	case *proto.SubscribeEvent:
		return fmt.Sprintf("event %s #%d", m.Event, m.Index)
	case *proto.RecordStreamKilled:
		return fmt.Sprintf("record stream %d killed", m.StreamIndex)
	case *proto.RecordStreamMoved:
		return fmt.Sprintf("record stream %d moved to source %d %q suspended=%v", m.StreamIndex, m.DestIndex, m.DestName, m.Suspended)
	case *proto.RecordStreamSuspended:
		return fmt.Sprintf("record stream %d suspended=%v", m.StreamIndex, m.Suspended)
	case *proto.Started:
		return fmt.Sprintf("started %d", m.StreamIndex)
	case *proto.Overflow:
		return fmt.Sprintf("overflow %d", m.StreamIndex)
	case *proto.Underflow:
		return fmt.Sprintf("underflow %d", m.StreamIndex)
	case *proto.Request:
		return ""
	default:
		return fmt.Sprintf("%T %+v", msg, msg)
	}
}
