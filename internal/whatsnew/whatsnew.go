// Package whatsnew reads the changelog, CHANGELOG.md at the repository's
// root, into the releases the page shows as What's new: each release's
// version, date, name, highlights and sections, and its banner. The
// binary, the site and the release script read that one file, so the
// format is strict: a line it doesn't allow is an error naming the line.
package whatsnew

import (
	"strings"

	"github.com/Data-Corruption/dens.chat/internal/build"
	"golang.org/x/mod/semver"
)

// Release is one release's notes. Name, Highlights and Banner are left out
// of its JSON where it has none.
type Release struct {
	Version    string   `json:"version"`
	Date       string   `json:"date"`
	Name       string   `json:"name,omitempty"`
	Highlights []string `json:"highlights,omitempty"`
	// Banner is the address the page loads the release's banner from.
	Banner   string    `json:"banner,omitempty"`
	Sections []Section `json:"sections"`
}

// Section is a release's section, as Added or Fixed, and its items.
type Section struct {
	Title string   `json:"title"`
	Items []string `json:"items"`
}

// News is what the page is given: every release, newest first, and
// Current, the one whose notes are this build's, or "".
type News struct {
	Current  string    `json:"current"`
	Releases []Release `json:"releases"`
}

// BannerDir is where a release's banner is among the page's assets.
const BannerDir = "whatsnew"

// BannerAsset is the path of version's banner among the page's assets.
func BannerAsset(version string) string { return BannerDir + "/" + version + ".gif" }

// ForVersion is the news for a build of version: releases, each with the
// address banner gives its banner, "" for none, and the release that's the
// build's. releases is left as it was.
func ForVersion(releases []Release, version string, banner func(version string) string) News {
	out := make([]Release, len(releases))
	for i, r := range releases {
		r.Banner = banner(r.Version)
		out[i] = r
	}
	return News{Current: Current(releases, version), Releases: out}
}

// Current is the release whose notes are a build of version's: the version
// with any prerelease dropped, as v1.20.0-m27.2 reads v1.20.0, where
// releases has it; for a development build, the newest; else "".
func Current(releases []Release, version string) string {
	if version == build.DevVersion {
		if len(releases) == 0 {
			return ""
		}
		return releases[0].Version
	}
	if !semver.IsValid(version) {
		return ""
	}
	v := strings.TrimSuffix(version, semver.Build(version))
	v = strings.TrimSuffix(v, semver.Prerelease(v))
	for _, r := range releases {
		if r.Version == v {
			return v
		}
	}
	return ""
}
