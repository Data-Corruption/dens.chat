package whatsnew_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"image/gif"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	dens "github.com/Data-Corruption/dens.chat"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/whatsnew"
)

// The release script's rule, as scripts/ci/release.sh's changelog_version
// writes it, and its reading in Go: a line it matches is a release, the
// version its group, and the first such line the release it publishes.
const scriptRule = `sed -n 's/^## \[\(.*\)\] - .*/\1/p' CHANGELOG.md | head -n 1`

var scriptHeading = regexp.MustCompile(`^## \[(.*)\] - .*`)

// scriptVersions is every version the script's rule reads in text, line by
// line as sed reads it, in order; the first is the one it publishes.
func scriptVersions(text string) []string {
	versions := []string{}
	for _, line := range strings.Split(text, "\n") {
		if m := scriptHeading.FindStringSubmatch(line); m != nil {
			versions = append(versions, m[1])
		}
	}
	return versions
}

func versions(releases []whatsnew.Release) []string {
	out := []string{}
	for _, r := range releases {
		out = append(out, r.Version)
	}
	return out
}

// Every release v1.20.0 shipped after, as CHANGELOG.md holds them.
var released = []string{
	"v1.19.0", "v1.18.0", "v1.17.0", "v1.16.0", "v1.15.0", "v1.14.1", "v1.14.0", "v1.13.0", "v1.12.0", "v1.11.0", "v1.10.1", "v1.10.0",
	"v1.9.0", "v1.8.0", "v1.7.0", "v1.6.0", "v1.5.1", "v1.5.0", "v1.4.0", "v1.3.0", "v1.2.0", "v1.1.0", "v1.0.0",
}

// The release script's rule is the one these tests read headings by.
func TestTheScriptsRule(t *testing.T) {
	script, err := os.ReadFile(filepath.Join("..", "..", "scripts", "ci", "release.sh"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(script), scriptRule) {
		t.Fatalf("scripts/ci/release.sh no longer reads the version with %s: read headings here as it does", scriptRule)
	}
}

// The changelog the binary carries reads whole, and the release script
// reads the same releases from it, the newest first.
func TestTheChangelogReads(t *testing.T) {
	releases, err := whatsnew.Parse(dens.Changelog())
	if err != nil {
		t.Fatal(err)
	}
	if got, want := versions(releases), scriptVersions(dens.Changelog()); !slices.Equal(got, want) {
		t.Fatalf("the parser reads the releases %v, the release script %v", got, want)
	}
}

// Every release before v1.20.0 has its sections, each with its items, and
// no name or highlights.
func TestEveryReleasedSectionReads(t *testing.T) {
	releases, err := whatsnew.Parse(dens.Changelog())
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]whatsnew.Release{}
	for _, r := range releases {
		by[r.Version] = r
	}
	for _, v := range released {
		r, ok := by[v]
		if !ok {
			t.Errorf("%s is missing", v)
			continue
		}
		if r.Date == "" || r.Name != "" || len(r.Highlights) > 0 || len(r.Sections) == 0 {
			t.Errorf("%s: dated %q, named %q, %d highlights and %d sections; want a date and sections alone", v, r.Date, r.Name, len(r.Highlights), len(r.Sections))
		}
		for _, s := range r.Sections {
			if s.Title == "" || len(s.Items) == 0 || slices.Contains(s.Items, "") {
				t.Errorf("%s: the section %q holds %q", v, s.Title, s.Items)
			}
		}
	}
	if first := by["v1.0.0"]; len(first.Sections) != 1 || first.Sections[0].Title != "Added" || first.Sections[0].Items[0] != "Initial release." {
		t.Errorf("v1.0.0 reads %+v", first)
	}
}

// doc is a changelog of lines, each ending in a newline.
func doc(lines ...string) string { return strings.Join(lines, "\n") + "\n" }

// The parser and the release script read every heading alike: where the
// parser reads a changelog, the script reads the same releases from it, in
// the same order, with the same versions; where it doesn't, it names the
// line, and the changelog can't ship.
func TestTheParserAndTheScriptReadHeadingsAlike(t *testing.T) {
	// slot is a changelog with h on line 9, where a release's heading may
	// stand.
	slot := func(h string) string {
		return doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "### Added", "", "- An item.", "", h, "", "### Fixed", "", "- Another.")
	}
	for _, c := range []struct {
		name    string
		text    string
		refused int      // the line the parser refuses, or 0
		script  []string // what the script reads
	}{
		{"a heading", slot("## [v1.2.0] - 2026-10-23"), 0, []string{"v1.3.0", "v1.2.0"}},
		{"no date", slot("## [v1.2.0]"), 9, []string{"v1.3.0"}},
		{"an empty date", slot("## [v1.2.0] - "), 9, []string{"v1.3.0", "v1.2.0"}},
		{"words after the date", slot("## [v1.2.0] - 2026-10-23 (yanked)"), 9, []string{"v1.3.0", "v1.2.0"}},
		{"two spaces after ##", slot("##  [v1.2.0] - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"two spaces before the dash", slot("## [v1.2.0]  - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"two spaces after the dash", slot("## [v1.2.0] -  2026-10-23"), 9, []string{"v1.3.0", "v1.2.0"}},
		{"a space first", slot(" ## [v1.2.0] - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"a space last", slot("## [v1.2.0] - 2026-10-23 "), 9, []string{"v1.3.0", "v1.2.0"}},
		{"a tab for a space", slot("## [v1.2.0] -\t2026-10-23"), 9, []string{"v1.3.0"}},
		{"a no-break space", slot("## [v1.2.0] -\u00a02026-10-23"), 9, []string{"v1.3.0"}},
		{"a bracket in the version", slot("## [v1.2.0]] - 2026-10-23"), 9, []string{"v1.3.0", "v1.2.0]"}},
		{"a second ] - ", slot("## [v1.2.0] - 2026-10-23] - 2026-10-24"), 9, []string{"v1.3.0", "v1.2.0] - 2026-10-23"}},
		{"no v", slot("## [1.2.0] - 2026-10-23"), 9, []string{"v1.3.0", "1.2.0"}},
		{"a short version", slot("## [v1.2] - 2026-10-23"), 9, []string{"v1.3.0", "v1.2"}},
		{"a prerelease", slot("## [v1.2.0-rc.1] - 2026-10-23"), 9, []string{"v1.3.0", "v1.2.0-rc.1"}},
		{"a version given twice", slot("## [v1.3.0] - 2026-10-24"), 9, []string{"v1.3.0", "v1.3.0"}},
		{"an older release above", slot("## [v1.4.0] - 2026-10-26"), 9, []string{"v1.3.0", "v1.4.0"}},
		{"## without a space", slot("##[v1.2.0] - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"###", slot("### [v1.2.0] - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"#", slot("# [v1.2.0] - 2026-10-23"), 9, []string{"v1.3.0"}},
		{"a carriage return", slot("## [v1.2.0] - 2026-10-23\r"), 9, []string{"v1.3.0", "v1.2.0"}},
		{"in a list's item", doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "### Added", "", "- An item.", "- ## [v1.2.0] - 2026-10-23"), 8, []string{"v1.3.0"}},
		{"under an item, indented", doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "### Added", "", "- An item.", "  ## [v1.2.0] - 2026-10-23"), 8, []string{"v1.3.0"}},
		{"in a release's name's place", doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "## [v1.2.0]", "", "### Added", "", "- An item."), 5, []string{"v1.3.0"}},
		{"a heading where a name goes", doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "## [v1.2.0] - 2026-10-23", "", "### Added", "", "- An item."), 0, []string{"v1.3.0", "v1.2.0"}},
		{"first above the title", doc("## [v1.4.0] - 2026-10-26", "", "# Changelog", "", "## [v1.3.0] - 2026-10-24"), 1, []string{"v1.4.0", "v1.3.0"}},
		{"line endings of Windows", strings.ReplaceAll(slot("## [v1.2.0] - 2026-10-23"), "\n", "\r\n"), 1, []string{"v1.3.0", "v1.2.0"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := scriptVersions(c.text); !slices.Equal(got, c.script) {
				t.Fatalf("the script reads %q, want %q", got, c.script)
			}
			releases, err := whatsnew.Parse(c.text)
			var line *whatsnew.LineError
			switch {
			case err == nil && c.refused != 0:
				t.Fatalf("the parser reads %v, where it should refuse line %d", versions(releases), c.refused)
			case err == nil && !slices.Equal(versions(releases), c.script):
				t.Fatalf("the parser reads %v, the script %v", versions(releases), c.script)
			case err != nil && !errors.As(err, &line):
				t.Fatalf("the parser fails with %v, naming no line", err)
			case err != nil && line.Line != c.refused:
				t.Fatalf("the parser refuses line %d (%v), want %d", line.Line, err, c.refused)
			}
		})
	}
}

// Each thing the format doesn't allow is refused, with its line named.
func TestTheFormatsRefusals(t *testing.T) {
	release := func(lines ...string) string {
		return doc(append([]string{"# Changelog", "", "## [v1.3.0] - 2026-10-24", ""}, lines...)...)
	}
	for _, c := range []struct {
		name string
		text string
		line int
	}{
		{"another title", doc("# Change log", "", "## [v1.3.0] - 2026-10-24"), 1},
		{"a byte-order mark", doc("\ufeff# Changelog", "", "## [v1.3.0] - 2026-10-24"), 1},
		{"no blank under the title", doc("# Changelog", "## [v1.3.0] - 2026-10-24"), 2},
		{"words before any release", doc("# Changelog", "", "All the notable changes.", "", "## [v1.3.0] - 2026-10-24"), 3},
		{"a section before any release", doc("# Changelog", "", "### Added", "", "- An item."), 3},
		{"an item before any release", doc("# Changelog", "", "- An item."), 3},
		{"two blank lines", release("### Added", "", "", "- An item."), 7},
		{"a blank line at the end", release("### Added", "", "- An item.", ""), 8},
		{"not UTF-8", release("### Added", "", "- An item \xff."), 7},
		{"a tab", release("### Added", "", "- An\titem."), 7},
		{"a date that isn't one", doc("# Changelog", "", "## [v1.3.0] - 2026-13-01"), 3},
		{"no blank above a heading", release("### Added", "", "- An item.", "## [v1.2.0] - 2026-10-23"), 8},
		{"no blank above a section", release("### Added", "", "- An item.", "### Fixed"), 8},
		{"no blank above an item", release("### Added", "- An item."), 6},
		{"no blank under a heading", doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "### Added", "", "- An item."), 4},
		{"a section with no items", release("### Added", "", "### Fixed", "", "- An item."), 5},
		{"a section with no items, last", release("### Added", "", "- An item.", "", "### Fixed"), 9},
		{"a section with no items, above a heading", release("### Added", "", "## [v1.2.0] - 2026-10-23"), 5},
		{"a section given twice", release("### Added", "", "- An item.", "", "### Added", "", "- Another."), 9},
		{"a section's title marked", release("### **Added**", "", "- An item."), 5},
		{"a section's title of nothing", release("### ", "", "- An item."), 5},
		{"a list split by a blank", release("### Added", "", "- An item.", "", "- Another."), 9},
		{"a second list of highlights", release("- A highlight.", "", "- Another."), 7},
		{"highlights under the sections", release("### Added", "", "- An item.", "", "Words", "", "- A highlight."), 9},
		{"a line that goes on from an item", release("### Added", "", "- An item", "  that goes on."), 8},
		{"a nested list", release("### Added", "", "- An item.", "  - Under it."), 8},
		{"a name marked", release("The **Big** Update", "", "### Added", "", "- An item."), 5},
		{"a name that's a heading", release("#### The Big Update", "", "### Added", "", "- An item."), 5},
		{"a name after the highlights", release("- A highlight.", "", "The Big Update"), 7},
		{"an item of nothing", release("### Added", "", "- "), 7},
		{"an item marked as no list may be", release("### Added", "", "- A [link](https://dens.chat)."), 7},
		{"a list's item with a star", release("### Added", "", "* An item."), 7},
		{"a numbered list", release("### Added", "", "1. An item."), 7},
	} {
		t.Run(c.name, func(t *testing.T) {
			releases, err := whatsnew.Parse(c.text)
			var line *whatsnew.LineError
			switch {
			case err == nil:
				t.Fatalf("read %+v, want line %d refused", releases, c.line)
			case !errors.As(err, &line):
				t.Fatalf("%v names no line", err)
			case line.Line != c.line:
				t.Fatalf("refused line %d (%v), want %d", line.Line, err, c.line)
			}
		})
	}
}

// An item's text is text, bold and code, as the page draws it, and the
// rest of what Markdown reads as markup is refused; the page's tests read
// the same cases.
func TestItemsSpans(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "inline.json"))
	if err != nil {
		t.Fatal(err)
	}
	var cases struct {
		Drawn []struct {
			Text  string      `json:"text"`
			Spans [][2]string `json:"spans"`
		} `json:"drawn"`
		Refused []string `json:"refused"`
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases.Drawn {
		spans, why := whatsnew.Spans(c.Text)
		if why != "" {
			t.Errorf("%q is refused: it %s", c.Text, why)
			continue
		}
		got := [][2]string{}
		for _, s := range spans {
			got = append(got, [2]string{s.Kind, s.Text})
		}
		if !reflect.DeepEqual(got, c.Spans) {
			t.Errorf("%q reads %q, want %q", c.Text, got, c.Spans)
		}
		if _, err := whatsnew.Parse(doc("# Changelog", "", "## [v1.3.0] - 2026-10-24", "", "### Added", "", "- "+c.Text)); err != nil {
			t.Errorf("an item %q: %v", c.Text, err)
		}
	}
	for _, text := range cases.Refused {
		if spans, why := whatsnew.Spans(text); why == "" {
			t.Errorf("%q reads %v, want it refused", text, spans)
		}
	}
	if len(cases.Drawn) == 0 || len(cases.Refused) == 0 {
		t.Fatal("no cases")
	}
}

// A release's name, its highlights and its sections read, each optional
// and in that order.
func TestANamedRelease(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "named.md"))
	if err != nil {
		t.Fatal(err)
	}
	releases, err := whatsnew.Parse(string(data))
	if err != nil {
		t.Fatal(err)
	}
	want := []whatsnew.Release{
		{
			Version: "v1.20.0", Date: "2026-12-11", Name: "The Kitchen Sink Update",
			Highlights: []string{"A highlight, with **bold**.", "Another, with `code`."},
			Sections:   []whatsnew.Section{{Title: "Added", Items: []string{"An item."}}, {Title: "Fixed", Items: []string{"Another."}}},
		},
		{Version: "v1.19.5", Date: "2026-12-10", Highlights: []string{"A highlight, under no name."}, Sections: []whatsnew.Section{}},
		{Version: "v1.19.1", Date: "2026-12-09", Name: "A name alone", Sections: []whatsnew.Section{}},
		{Version: "v1.19.0", Date: "2026-12-08", Sections: []whatsnew.Section{{Title: "Added", Items: []string{"Sections alone, as every release before v1.20.0."}}}},
	}
	if !reflect.DeepEqual(releases, want) {
		t.Fatalf("read %+v\nwant %+v", releases, want)
	}
}

// The page is given every release, newest first, each with its banner's
// address where it has one, and the build's own; what a release lacks is
// left out, but its sections, which may be none.
func TestTheNews(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "named.md"))
	if err != nil {
		t.Fatal(err)
	}
	releases, err := whatsnew.Parse(string(data))
	if err != nil {
		t.Fatal(err)
	}
	banner := func(v string) string {
		if v == "v1.20.0" {
			return "/assets/whatsnew/v1.20.0.0123456789abcdef.gif"
		}
		return ""
	}
	news := whatsnew.ForVersion(releases, "v1.20.0", banner)
	if releases[0].Banner != "" {
		t.Error("ForVersion changed the releases it was given")
	}
	out, err := json.Marshal(news)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Current  string           `json:"current"`
		Releases []map[string]any `json:"releases"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatal(err)
	}
	if got.Current != "v1.20.0" || len(got.Releases) != 4 {
		t.Fatalf("%s", out)
	}
	keys := func(m map[string]any) []string {
		var k []string
		for key := range m {
			k = append(k, key)
		}
		slices.Sort(k)
		return k
	}
	for i, want := range [][]string{
		{"banner", "date", "highlights", "name", "sections", "version"},
		{"date", "highlights", "sections", "version"},
		{"date", "name", "sections", "version"},
		{"date", "sections", "version"},
	} {
		if k := keys(got.Releases[i]); !slices.Equal(k, want) {
			t.Errorf("release %d has %v, want %v", i, k, want)
		}
	}
	if b := got.Releases[0]["banner"]; b != "/assets/whatsnew/v1.20.0.0123456789abcdef.gif" {
		t.Errorf("the banner is %v", b)
	}
	if !bytes.Contains(out, []byte(`"version":"v1.19.5","date":"2026-12-10","highlights":["A highlight, under no name."],"sections":[]`)) {
		t.Errorf("a release of no sections: %s", out)
	}
	empty, _ := json.Marshal(whatsnew.ForVersion([]whatsnew.Release{}, "v1.20.0", banner))
	if string(empty) != `{"current":"","releases":[]}` {
		t.Errorf("no releases: %s", empty)
	}
}

// The build's notes are its release's, a prerelease's its coming
// release's, and a development build's the newest; a version the
// changelog lacks has none.
func TestCurrent(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "named.md"))
	if err != nil {
		t.Fatal(err)
	}
	releases, err := whatsnew.Parse(string(data))
	if err != nil {
		t.Fatal(err)
	}
	for version, want := range map[string]string{
		"v1.19.0":           "v1.19.0",
		"v1.20.0":           "v1.20.0",
		"v1.20.0-m27.2":     "v1.20.0",
		"v1.20.0-rc.1+arm":  "v1.20.0",
		build.DevVersion:    "v1.20.0",
		"v1.21.0":           "",
		"v1.21.0-m28.1":     "",
		"v1.20":             "",
		"1.20.0":            "",
		"":                  "",
		"v0.0.0-other.dev1": "",
	} {
		if got := whatsnew.Current(releases, version); got != want {
			t.Errorf("%q: %q, want %q", version, got, want)
		}
	}
	if got := whatsnew.Current(nil, build.DevVersion); got != "" {
		t.Errorf("a development build with no releases: %q", got)
	}
	all, err := whatsnew.Parse(dens.Changelog())
	if err != nil {
		t.Fatal(err)
	}
	if got := whatsnew.Current(all, "v1.19.0"); got != "v1.19.0" {
		t.Errorf("v1.19.0 in the changelog: %q", got)
	}
	if got := whatsnew.Current(all, build.DevVersion); got != all[0].Version {
		t.Errorf("a development build: %q, want the newest, %s", got, all[0].Version)
	}
}

// bannerLimit is the most a banner may weigh.
const bannerLimit = 150 << 10

// Each banner among the page's assets is a GIF of 150 KiB at most, three
// times as wide as it's high, named for a release in the changelog. There
// may be none.
func TestBanners(t *testing.T) {
	dir := filepath.Join("..", "ui", "assets", whatsnew.BannerDir)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	releases, err := whatsnew.Parse(dens.Changelog())
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		version, ok := strings.CutSuffix(e.Name(), ".gif")
		if !ok || !e.Type().IsRegular() || !slices.Contains(versions(releases), version) {
			t.Errorf("%s isn't a release's banner, <version>.gif, for a release in CHANGELOG.md", e.Name())
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if len(data) > bannerLimit {
			t.Errorf("%s is %d bytes, more than %d", e.Name(), len(data), bannerLimit)
		}
		cfg, err := gif.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			t.Errorf("%s isn't a GIF: %v", e.Name(), err)
			continue
		}
		if cfg.Width != 3*cfg.Height {
			t.Errorf("%s is %d by %d, not 3 wide to 1 high", e.Name(), cfg.Width, cfg.Height)
		}
	}
}
