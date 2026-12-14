//go:build linux

package main

import (
	"flag"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jfreymuth/pulse/proto"
)

// app is a playback stream with what names its app.
type app struct {
	input  *proto.GetSinkInputInfoReply
	client *proto.GetClientInfoReply
}

// name is what the spike would show a member: the client's
// application.name, else the stream's.
func (a app) name() string {
	if a.client != nil {
		if v, ok := a.client.Properties["application.name"]; ok {
			return v.String()
		}
		if a.client.Application != "" {
			return a.client.Application
		}
	}
	if v, ok := a.input.Properties["application.name"]; ok {
		return v.String()
	}
	return a.input.MediaName
}

func prop(p proto.PropList, key string) string {
	if v, ok := p[key]; ok {
		return strings.TrimRight(v.String(), "\x00")
	}
	return ""
}

// apps lists every playback stream with its client.
func apps(k *conn) ([]app, error) {
	var inputs proto.GetSinkInputInfoListReply
	if err := k.c.Request(&proto.GetSinkInputInfoList{}, &inputs); err != nil {
		return nil, fmt.Errorf("sink inputs: %w", err)
	}
	var out []app
	for _, in := range inputs {
		a := app{input: in}
		if in.ClientIndex != proto.Undefined {
			var cl proto.GetClientInfoReply
			if err := k.c.Request(&proto.GetClientInfo{ClientIndex: in.ClientIndex}, &cl); err == nil {
				a.client = &cl
			}
		}
		out = append(out, a)
	}
	return out, nil
}

// keys are the properties that might name an app or tell its process.
var keys = []string{
	"application.name", "application.process.binary", "application.process.id",
	"application.id", "application.icon_name", "media.role", "media.name",
	"pipewire.access.portal.app_id", "pipewire.sec.pid", "pipewire.sec.flatpak",
	"application.process.machine_id", "window.x11.display", "node.name", "object.serial",
}

func list(args []string) error {
	fs := flag.NewFlagSet("list", flag.ExitOnError)
	all := fs.Bool("props", false, "print every property of each stream and client")
	fs.Parse(args)
	k, err := connect("Dens spike list", nil)
	if err != nil {
		return err
	}
	defer k.close()
	as, err := apps(k)
	if err != nil {
		return err
	}
	for _, a := range as {
		in := a.input
		fmt.Printf("sink-input #%d client #%d sink #%d %s %dch %dHz corked=%v muted=%v vol=%v name=%q media=%q\n",
			in.SinkInputIndex, in.ClientIndex, in.SinkIndex, fmtName(in.Format), in.Channels, in.Rate, in.Corked, in.Muted,
			in.ChannelVolumes, a.name(), in.MediaName)
		dump("  input", in.Properties, *all)
		if a.client != nil {
			dump("  client", a.client.Properties, *all)
		}
	}
	return nil
}

func dump(what string, p proto.PropList, all bool) {
	if all {
		names := make([]string, 0, len(p))
		for n := range p {
			names = append(names, n)
		}
		sort.Strings(names)
		for _, n := range names {
			fmt.Printf("%s %s=%q\n", what, n, prop(p, n))
		}
		return
	}
	var parts []string
	for _, n := range keys {
		if v := prop(p, n); v != "" {
			parts = append(parts, fmt.Sprintf("%s=%q", n, v))
		}
	}
	fmt.Printf("%s %s\n", what, strings.Join(parts, " "))
}

func fmtName(f byte) string {
	switch f {
	case proto.FormatInt16LE:
		return "s16le"
	case proto.FormatFloat32LE:
		return "float32le"
	case proto.FormatInt32LE:
		return "s32le"
	}
	return fmt.Sprintf("format%d", f)
}

func watch(args []string) error {
	fs := flag.NewFlagSet("watch", flag.ExitOnError)
	secs := fs.Float64("secs", 10, "how long to watch")
	fs.Parse(args)
	k, err := connect("Dens spike watch", nil)
	if err != nil {
		return err
	}
	defer k.close()
	if err := k.c.Request(&proto.Subscribe{Mask: proto.SubscriptionMaskSinkInput | proto.SubscriptionMaskClient | proto.SubscriptionMaskSourceInput}, nil); err != nil {
		return err
	}
	start := time.Now()
	end := time.After(time.Duration(*secs * float64(time.Second)))
	for {
		select {
		case <-end:
			return nil
		case m := <-k.msgs:
			if s := describe(m); s != "" {
				fmt.Printf("%7.3f %s\n", time.Since(start).Seconds(), s)
			}
		}
	}
}
