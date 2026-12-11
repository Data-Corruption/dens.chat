package whatsnew

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/mod/semver"
)

// LineError is a line of the changelog that its format doesn't allow.
type LineError struct {
	Line int // counted from 1
	Why  string
}

func (e *LineError) Error() string { return fmt.Sprintf("CHANGELOG.md's line %d %s", e.Line, e.Why) }

// heading is a release's heading as scripts/ci/release.sh's
// changelog_version reads one, sed -n 's/^## \[\(.*\)\] - .*/\1/p': a line
// it matches is a release, its version all that its greedy group takes, up
// to the line's last "] - ". What follows is the date.
var heading = regexp.MustCompile(`^## \[(.*)\] - (.*)$`)

const title = "# Changelog"

// The blocks of a release, in their order; a line's place is the block
// the line before it ended.
type place int

const (
	top        place = iota // the file's title
	head                    // a release's heading
	named                   // its name
	highlights              // its highlights
	section                 // a section's title
	items                   // a section's items
)

type parser struct {
	releases []Release
	at       place
	blank    bool // the line before was blank
	opened   int  // the line of the last section's title
}

// Parse reads a changelog: its title, then its releases, newest first,
// each its heading, "## [vX.Y.Z] - YYYY-MM-DD", then, each optional and in
// this order, its name, a line of plain text; its highlights, a list; and
// its sections, each "### Title" over a list. Every list item is a line,
// "- " and its text, which holds **bold** and `code` and no other markup,
// and one blank line separates each block from the next. The file may end
// with a newline or without.
func Parse(changelog string) ([]Release, error) {
	lines := strings.Split(changelog, "\n")
	if len(lines) > 1 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	p := parser{releases: []Release{}}
	for i, line := range lines {
		if err := p.line(i+1, line); err != nil {
			return nil, fmt.Errorf("read the changelog: %w", err)
		}
	}
	if err := p.end(len(lines)); err != nil {
		return nil, fmt.Errorf("read the changelog: %w", err)
	}
	return p.releases, nil
}

func refuse(n int, why string, args ...any) error {
	return &LineError{Line: n, Why: fmt.Sprintf(why, args...)}
}

func (p *parser) line(n int, s string) error {
	switch {
	case !utf8.ValidString(s):
		return refuse(n, "isn't UTF-8")
	case strings.HasSuffix(s, "\r"):
		return refuse(n, "ends in a carriage return; the changelog's lines end in a line feed alone")
	case strings.IndexFunc(s, unicode.IsControl) >= 0:
		return refuse(n, "holds a control character, as a tab")
	case n == 1:
		if s != title {
			return refuse(n, "isn't the title, %q", title)
		}
		return nil
	}
	if s == "" {
		if p.blank {
			return refuse(n, "is a second blank line in a row")
		}
		p.blank = true
		return nil
	}
	after := p.blank
	p.blank = false
	if m := heading.FindStringSubmatch(s); m != nil {
		if !after {
			return refuse(n, "is a release's heading with no blank line above it")
		}
		if p.at == section {
			return refuse(p.opened, "is a section with no items")
		}
		return p.release(n, m[1], m[2])
	}
	if t, ok := strings.CutPrefix(s, "### "); ok {
		switch {
		case !after:
			return refuse(n, "is a section's title with no blank line above it")
		case p.at == top:
			return refuse(n, "is a section before any release")
		case p.at == section:
			return refuse(p.opened, "is a section with no items")
		}
		if why := plain(t); why != "" {
			return refuse(n, "is a section's title that %s", why)
		}
		r := &p.releases[len(p.releases)-1]
		if slices.ContainsFunc(r.Sections, func(s Section) bool { return s.Title == t }) {
			return refuse(n, "is a second section %q in %s", t, r.Version)
		}
		r.Sections = append(r.Sections, Section{Title: t, Items: []string{}})
		p.at, p.opened = section, n
		return nil
	}
	if text, ok := strings.CutPrefix(s, "- "); ok {
		next := p.at
		switch {
		case !after && (p.at == highlights || p.at == items):
		case after && (p.at == head || p.at == named):
			next = highlights
		case after && p.at == section:
			next = items
		case !after:
			return refuse(n, "is a list's item with no blank line above it")
		default:
			return refuse(n, "is a list's item where no list goes: a release's highlights are one list, under its name, and each section's items one, under its title")
		}
		if why := marked(text); why != "" {
			return refuse(n, "is an item that %s", why)
		}
		r := &p.releases[len(p.releases)-1]
		if next == highlights {
			r.Highlights = append(r.Highlights, text)
		} else {
			last := &r.Sections[len(r.Sections)-1]
			last.Items = append(last.Items, text)
		}
		p.at = next
		return nil
	}
	if after && p.at == head {
		if why := plain(s); why != "" {
			return refuse(n, "is a release's name that %s", why)
		}
		p.releases[len(p.releases)-1].Name = s
		p.at = named
		return nil
	}
	return refuse(n, "isn't a release's heading, name or highlight, a section's title or an item, each after a blank line, or a line of a list")
}

// release starts a release at line n, its heading's version and date
// as given.
func (p *parser) release(n int, version, date string) error {
	if !semver.IsValid(version) || semver.Canonical(version) != version || semver.Prerelease(version) != "" {
		return refuse(n, "names the version %q, which isn't vX.Y.Z", version)
	}
	if d, err := time.Parse(time.DateOnly, date); err != nil || d.Format(time.DateOnly) != date {
		return refuse(n, "gives the date %q, which isn't YYYY-MM-DD", date)
	}
	if k := len(p.releases); k > 0 && semver.Compare(version, p.releases[k-1].Version) >= 0 {
		return refuse(n, "names %s, which isn't older than %s above it", version, p.releases[k-1].Version)
	}
	p.releases = append(p.releases, Release{Version: version, Date: date, Sections: []Section{}})
	p.at = head
	return nil
}

func (p *parser) end(last int) error {
	switch {
	case p.at == section:
		return refuse(p.opened, "is a section with no items")
	case p.blank:
		return refuse(last, "is a blank line at the file's end")
	}
	return nil
}

// Span is a piece of an item's text: plain text, bold or code.
type Span struct {
	Kind string // "text", "bold" or "code"
	Text string
}

// plain says how a name or a section's title isn't plain text, or "".
func plain(s string) string {
	spans, why := Spans(s)
	if why != "" {
		return why
	}
	if len(spans) != 1 || spans[0].Kind != "text" {
		return "holds markup, which only an item may"
	}
	return ""
}

// marked says how an item's text isn't text with bold and code alone, or
// "".
func marked(s string) string {
	_, why := Spans(s)
	return why
}

// ASCII punctuation, which may stand before bold's opening ** and after
// its closing one: Markdown reads ** as bold only at a word's edge, and
// a Markdown reader reads it there whichever Unicode marks it counts as
// punctuation.
const punctuation = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"

// Spans splits an item's text into its plain text, bold and code, or says
// how it holds anything else that a Markdown reader, as GitHub's of the
// file, would read as markup: a link, HTML, an escape, emphasis or a block
// of its own. The page and the site draw bold and code alone, and the rest
// as text.
func Spans(s string) ([]Span, string) {
	switch {
	case s == "":
		return nil, "is empty"
	case strings.TrimSpace(s) != s:
		return nil, "starts or ends with a space"
	case strings.IndexFunc(s, unicode.IsControl) >= 0:
		return nil, "holds a control character"
	}
	if block := blockStart(s); block != "" {
		return nil, "starts as " + block
	}
	var spans []Span
	var text strings.Builder
	flush := func() {
		if text.Len() > 0 {
			spans = append(spans, Span{"text", text.String()})
			text.Reset()
		}
	}
	for i := 0; i < len(s); {
		switch c := s[i]; {
		case c == '`':
			end := strings.IndexByte(s[i+1:], '`')
			switch {
			case end < 0:
				return nil, "holds a ` that opens code nothing closes"
			case end == 0:
				return nil, "holds `` , which isn't code"
			}
			code := s[i+1 : i+1+end]
			if strings.TrimSpace(code) != code {
				return nil, "holds code that starts or ends with a space"
			}
			flush()
			spans = append(spans, Span{"code", code})
			i += end + 2
		case c == '*':
			if !strings.HasPrefix(s[i:], "**") || strings.HasPrefix(s[i:], "***") {
				return nil, "holds a * that isn't half of a pair of **"
			}
			before, _ := utf8.DecodeLastRuneInString(s[:i])
			if i > 0 && !unicode.IsSpace(before) && !strings.ContainsRune(punctuation, before) {
				return nil, "holds ** inside a word, which doesn't open bold"
			}
			end := strings.Index(s[i+2:], "**")
			if end < 0 {
				return nil, "holds ** that opens bold nothing closes"
			}
			bold := s[i+2 : i+2+end]
			after, _ := utf8.DecodeRuneInString(s[i+4+end:])
			switch {
			case bold == "" || strings.TrimSpace(bold) != bold:
				return nil, "holds bold that's empty, or starts or ends with a space"
			case i+4+end < len(s) && !unicode.IsSpace(after) && !strings.ContainsRune(punctuation, after):
				return nil, "holds ** inside a word, which doesn't close bold"
			case strings.Contains(bold, "`"):
				return nil, "holds code inside bold"
			}
			if why := plainText(bold); why != "" {
				return nil, why
			}
			flush()
			spans = append(spans, Span{"bold", bold})
			i += end + 4
		default:
			r, size := utf8.DecodeRuneInString(s[i:])
			text.WriteRune(r)
			i += size
		}
	}
	flush()
	for _, sp := range spans {
		if sp.Kind != "text" {
			continue
		}
		if why := plainText(sp.Text); why != "" {
			return nil, why
		}
	}
	return spans, ""
}

// entity is an HTML entity or character reference, which Markdown
// reads as the character it names.
var entity = regexp.MustCompile(`&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);`)

// plainText says what in text outside code a Markdown reader would take
// for markup, or "".
func plainText(s string) string {
	switch {
	case strings.ContainsAny(s, "*"):
		return "holds a * that isn't half of a pair of **"
	case strings.ContainsAny(s, "_"):
		return "holds _ outside code, which may be emphasis"
	case strings.ContainsAny(s, "[]"):
		return "holds a bracket outside code, as a link has"
	case strings.ContainsAny(s, "<"):
		return "holds < outside code, as HTML or a link has"
	case strings.ContainsAny(s, "\\"):
		return "holds \\ outside code, which escapes"
	case strings.ContainsAny(s, "~"):
		return "holds ~ outside code, which may strike through"
	case entity.MatchString(s):
		return "holds an HTML entity outside code"
	case address.MatchString(s):
		return "holds an address outside code, which a Markdown reader would make a link"
	}
	return ""
}

// address is the start of an address a Markdown reader that finds links
// in text would link, a scheme or www. and then a host: "https://" alone,
// as a line may name it, isn't one.
var address = regexp.MustCompile(`(?i)\b(?:[a-z][a-z0-9+.-]*://|www\.)[a-z0-9]`)

// orderedList is a numbered list's item, as "1. " or "2)".
var orderedList = regexp.MustCompile(`^[0-9]{1,9}[.)]( |$)`)

// blockStart names the block Markdown would read text as, starting a line
// or a list's item, or "".
func blockStart(s string) string {
	switch {
	case strings.HasPrefix(s, "#"):
		return "a heading"
	case strings.HasPrefix(s, ">"):
		return "a quote"
	case strings.HasPrefix(s, "|"):
		return "a table"
	case strings.ContainsRune("-+=_", rune(s[0])), strings.HasPrefix(s, "* "), s == "*":
		return "a list or a rule"
	case orderedList.MatchString(s):
		return "a numbered list"
	}
	return ""
}
