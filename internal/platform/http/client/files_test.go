package client

import (
	"bytes"
	"errors"
	"image"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

// The part of an animated picture a member framed comes as four whole
// numbers, and anything else is the page's mistake, said as such.
func TestParseCrop(t *testing.T) {
	if r, err := parseCrop("10,20,300,100"); err != nil || r != image.Rect(10, 20, 310, 120) {
		t.Fatalf("%v %v", r, err)
	}
	var input *denclient.InputError
	for _, s := range []string{"", "1,2,3", "1,2,3,4,5", "a,2,3,4", "-1,2,3,4", "1,2,3,70000", "1.5,2,3,4", "1, 2,3,4"} {
		if _, err := parseCrop(s); !errors.As(err, &input) {
			t.Errorf("%q: %v", s, err)
		}
	}
}

// A picture's crop is optional, as a video's emoji sends none, but one sent
// must read.
func TestPictureCrop(t *testing.T) {
	for query, want := range map[string]image.Rectangle{
		"picture=emoji":                   {},
		"picture=emoji&crop=0,0,40,20":    image.Rect(0, 0, 40, 20),
		"picture=badge&crop=10,10,96,96":  image.Rect(10, 10, 106, 106),
		"picture=avatar&crop=1,2,300,300": image.Rect(1, 2, 301, 302),
	} {
		q, _ := url.ParseQuery(query)
		if r, err := pictureCrop(q); err != nil || r != want {
			t.Errorf("%s: %v %v", query, r, err)
		}
	}
	var input *denclient.InputError
	for _, query := range []string{"picture=emoji&crop=", "picture=badge&crop=1,2,3"} {
		q, _ := url.ParseQuery(query)
		if _, err := pictureCrop(q); !errors.As(err, &input) {
			t.Errorf("%s: %v", query, err)
		}
	}
}

// A badge's picture, and a video for an emoji with no crop, go on to the
// den's service, which answers here that the den isn't joined; a crop that
// doesn't read stops at the route.
func TestAPictureGoesToTheDen(t *testing.T) {
	rt := peopleRouter(t)
	mux := chi.NewRouter()
	rt.mountFiles(mux)
	den := denproto.Bytes(denproto.Random(denproto.IDSize)).String()
	for query, want := range map[string]int{
		"picture=badge&crop=0,0,64,64": http.StatusNotFound,
		"picture=emoji":                http.StatusNotFound,
		"picture=emoji&crop=0,0":       http.StatusBadRequest,
	} {
		body := []byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")
		r := httptest.NewRequest(http.MethodPost, "/api/dens/"+den+"/uploads?"+query, bytes.NewReader(body))
		r.Header.Set(denproto.HeaderFilename, "emoji.gif")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want || want == http.StatusBadRequest && !strings.Contains(w.Body.String(), "couldn't be read") {
			t.Errorf("%s: %d %s", query, w.Code, w.Body)
		}
	}
}
