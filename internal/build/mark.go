package build

// MarkD is the D of Dens's mark, a speech bubble, as an SVG path in the
// mark's 48 by 48 box. The page draws it in the text's colour in the rail's
// DMs slot. Its counter is wound against its outline, so it fills the same
// under either fill rule, Android's among them.
const MarkD = `M17 11h6.5a12.5 12.5 0 0 1 0 25h-3l-6.5 5V14a3 3 0 0 1 3-3zm4 7v11h2.5a5.5 5.5 0 0 0 0-11z`

// Mark is Dens's mark, a white D on a rounded tile that fades from pink
// through violet to blue, as an SVG: the page's icon, and the app's on Linux
// desktops, where the installer puts it beside the .desktop file the
// shortcut helper needs. It's the public site's icon too
// (docs/static/favicon.svg), and the Flatpak's
// (scripts/flatpak/chat.dens.Dens.svg), which a test keeps the same, with
// the D's copies where nothing can draw from this one.
const Mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF4F9A"/><stop offset=".55" stop-color="#8B5CF6"/><stop offset="1" stop-color="#3B6CF6"/></linearGradient></defs><rect width="48" height="48" rx="12" fill="url(#g)"/><path fill="#FFFFFF" d="` + MarkD + `"/></svg>`
