// Package dens is what the repository's root gives the binary: the
// changelog, CHANGELOG.md, which the service reads into What's new. It
// lives here because a package can embed only the files under its own
// directory.
package dens

import _ "embed"

//go:embed CHANGELOG.md
var changelog string

// Changelog is CHANGELOG.md as this binary was built with it.
func Changelog() string { return changelog }
