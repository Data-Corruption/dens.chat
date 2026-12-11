package client

import (
	"net/http"
	"sync"

	dens "github.com/Data-Corruption/dens.chat"
	"github.com/Data-Corruption/dens.chat/internal/whatsnew"
	"github.com/Data-Corruption/dens.chat/pkg/xhttp"
)

// releases are the changelog's, read once: the binary carries it, so
// they're the same for the life of the process.
var releases = sync.OnceValues(func() ([]whatsnew.Release, error) {
	return whatsnew.Parse(dens.Changelog())
})

// handleWhatsNew gives the page every release's notes, newest first, and
// which are this build's, each banner at the address its asset is served
// from.
func (rt *router) handleWhatsNew(w http.ResponseWriter, r *http.Request) {
	all, err := releases()
	if err != nil {
		xhttp.Error(r.Context(), w, err)
		return
	}
	writeJSON(w, whatsnew.ForVersion(all, rt.a.BuildInfo().Version, rt.banner))
}

// banner is the address of version's banner among the page's assets, or
// "" where the build has none.
func (rt *router) banner(version string) string {
	if rt.a.UI == nil {
		return ""
	}
	if a := rt.a.UI.Assets[whatsnew.BannerAsset(version)]; a != nil {
		return a.URLPath
	}
	return ""
}
