package service_test

import (
	"bytes"
	"net/http"
	"strings"
	"testing"
	"time"
)

// The routes that link accounts, start over everywhere and order the dens are the paired
// page's alone: each refuses a browser that isn't paired, a request from
// another origin and one another site made, and answers the page's own
// with what its handler says.
func TestThePeopleAndDensRoutesAreThePagesAlone(t *testing.T) {
	a, client := startDevService(t)
	b := pair(t, a, client)
	den := strings.Repeat("ab", 32)
	ask := func(c *http.Client, path, origin, site string) int {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPost, b.base+path, bytes.NewReader([]byte(`{}`)))
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if site != "" {
			req.Header.Set("Sec-Fetch-Site", site)
		}
		resp, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	stranger := &http.Client{Timeout: 30 * time.Second}
	for path, own := range map[string]int{
		"/api/people/link":                        http.StatusBadRequest,
		"/api/people/unlink":                      http.StatusBadRequest,
		"/api/dens/start-over":                    http.StatusBadRequest,
		"/api/dens/order":                         http.StatusOK,
		"/api/dens/" + den + "/start-over/finish": http.StatusNotFound,
	} {
		if got := ask(stranger, path, b.base, ""); got != http.StatusUnauthorized {
			t.Errorf("%s from a browser that isn't paired: %d", path, got)
		}
		for _, from := range [][2]string{{"https://attacker.example", ""}, {"", ""}, {b.base, "cross-site"}} {
			if got := ask(b.http, path, from[0], from[1]); got != http.StatusForbidden {
				t.Errorf("%s from origin %q, site %q: %d", path, from[0], from[1], got)
			}
		}
		if got := ask(b.http, path, b.base, "same-origin"); got != own {
			t.Errorf("%s from the page: %d, want %d", path, got, own)
		}
	}
}
