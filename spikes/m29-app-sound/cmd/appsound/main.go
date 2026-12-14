//go:build linux

// appsound is the spike's probe of one app's sound over PulseAudio's
// protocol, as PulseAudio and PipeWire's pipewire-pulse serve it:
//
//	appsound list [-props]            the playback streams and their clients
//	appsound watch -secs N            sink-input and client events as they come
//	appsound rec -app NAME ...        record one app's streams, mixed, measured
//	appsound tone -name NAME ...      play test tones as an app of that name
//	appsound sources                  where the record streams of others sit
//
// Each prints lines a person reads; rec ends with a summary line.
package main

import (
	"fmt"
	"os"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: appsound list|watch|rec|tone ...")
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "list":
		err = list(os.Args[2:])
	case "watch":
		err = watch(os.Args[2:])
	case "rec":
		err = rec(os.Args[2:])
	case "tone":
		err = tone(os.Args[2:])
	default:
		err = fmt.Errorf("unknown command %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}
