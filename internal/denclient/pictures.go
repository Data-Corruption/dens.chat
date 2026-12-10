package denclient

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"io"
	"math"
	"strconv"
	"strings"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
)

// UploadAnimated makes an animated GIF or WebP into this member's picture
// or banner, one of the den's emoji, or an event's badge, which picture
// names, and uploads it for their profile, the emoji or the badge to use,
// as Upload does; replaces is the picture it takes the place of, if any.
// The page sends the file as it is, with the part of it the member framed,
// in its pixels, and this service makes each frame again, cropped and
// scaled, as a GIF of the picture's size, which a page's canvas can't. An
// emoji's or a badge's GIF is made at its largest side, and smaller until
// it fits what the den takes (media.Fit). An emoji may be a video too,
// sent with no part framed, which takes its whole picture, upright.
func (m *Manager) UploadAnimated(ctx context.Context, denID, picture string, crop image.Rectangle, name string, size int64, body io.Reader,
	replaces string) (Uploaded, error) {
	c, err := m.find(denID)
	if err != nil {
		return Uploaded{}, err
	}
	if replaces != "" {
		if err := checkID("file", replaces); err != nil {
			return Uploaded{}, err
		}
	}
	most, fitted := c.animatedLimit(picture)
	var p media.AnimatedPicture
	if !fitted {
		if p, err = animatedPicture(picture, crop); err != nil {
			return Uploaded{}, inputError(err)
		}
	}
	if size > media.MaxAnimationInput {
		return Uploaded{}, tooLargeFile(picture, size)
	}
	data, err := io.ReadAll(io.LimitReader(body, media.MaxAnimationInput+1))
	if err != nil {
		return Uploaded{}, err
	}
	if len(data) > media.MaxAnimationInput {
		return Uploaded{}, tooLargeFile(picture, int64(len(data)))
	}
	head := data[:min(len(data), media.SniffLen)]
	k := media.Sniff(head)
	switch {
	case picture == animatedEmoji && k == media.Video:
		return m.videoEmoji(ctx, c, crop, name, data, head, most, replaces)
	case picture == animatedEmoji && k != media.GIF && k != media.WebP:
		return Uploaded{}, inputError(errors.New("An animated emoji is a GIF, a WebP, or a video as an MP4, MOV or MKV, as phones record them."))
	case k != media.GIF && k != media.WebP:
		return Uploaded{}, inputError(errors.New("Only a GIF or a WebP can be an animated picture."))
	}
	if fitted {
		if crop, err = fittedCrop(picture, crop); err != nil {
			return Uploaded{}, inputError(err)
		}
	}
	gif, err := m.animate(ctx, func() ([]byte, error) {
		if fitted {
			return media.Fit(crop, most, func(p media.AnimatedPicture) ([]byte, error) { return media.CropAnimation(ctx, data, k, p) })
		}
		return media.CropAnimation(ctx, data, k, p)
	})
	var fit *media.FitError
	switch {
	case errors.Is(err, media.ErrAnimationTooLarge):
		return Uploaded{}, inputError(errors.New("This animation is too large to make a picture of: it has too many frames, or they're too large. " +
			"Try a shorter or smaller one."))
	case errors.As(err, &fit):
		return Uploaded{}, fitRefusal(picture, fit)
	case errors.Is(err, media.ErrAnimationTooLong):
		return Uploaded{}, inputError(fmt.Errorf("This animation comes out larger than the %d MB a %s can be. Try a shorter one.",
			p.MaxSize>>20, map[string]string{denproto.ProfileAvatar: "picture", denproto.ProfileBanner: "banner"}[picture]))
	case errors.Is(err, media.ErrNotFramed):
		return Uploaded{}, inputError(errors.New("The part of the picture you framed isn't on it."))
	case errors.Is(err, media.ErrMalformed):
		return Uploaded{}, inputError(errors.New("This file is damaged, or isn't the kind of image it starts out as, so it can't be a picture."))
	case err != nil:
		return Uploaded{}, err
	}
	return m.uploadTo(ctx, c, "", name, int64(len(gif)), bytes.NewReader(gif), replaces)
}

// What an animated emoji and a badge's picture name as their picture.
const (
	animatedEmoji = "emoji"
	animatedBadge = "badge"
)

// animatedLimit is the most an animated picture's GIF may take in c's den,
// for one fitted to it: an emoji's what the den takes, its owner's limit
// or the default an older den holds to, and a badge's the default, which a
// den holds a badge to whatever its owner set. A profile's picture and
// banner aren't fitted, and have sizes of their own.
func (c *conn) animatedLimit(picture string) (most int, fitted bool) {
	switch picture {
	case animatedEmoji:
		c.mu.Lock()
		defer c.mu.Unlock()
		var l *denproto.EmojiLimits
		if c.den != nil {
			l = c.den.emojiLimits
		}
		return denproto.AnimatedEmojiSize(l), true
	case animatedBadge:
		return denproto.DefaultAnimatedEmojiSize, true
	}
	return 0, false
}

// fittedCrop checks the part framed of an emoji or a badge: something to
// show, of any shape for an emoji, and square for a badge, give or take
// the rounding of a crop, which it's cut to.
func fittedCrop(picture string, crop image.Rectangle) (image.Rectangle, error) {
	w, h := crop.Dx(), crop.Dy()
	switch {
	case (w < 1 || h < 1) && picture == animatedBadge:
		return crop, errors.New("A badge needs something to show.")
	case w < 1 || h < 1:
		return crop, errors.New("An emoji needs something to show.")
	case picture == animatedBadge && (w-h > 1 || h-w > 1):
		return crop, errors.New("A badge is square.")
	case picture == animatedBadge:
		return image.Rectangle{Min: crop.Min, Max: crop.Min.Add(image.Pt(min(w, h), min(w, h)))}, nil
	}
	return crop, nil
}

// animatedPicture is what a profile's animated picture's GIF is to be: the
// part framed, which must have the picture's shape give or take the
// rounding of a crop, at its own size, but at most half a still's sides
// and at least a picture's least; and the most it may take.
func animatedPicture(picture string, crop image.Rectangle) (media.AnimatedPicture, error) {
	w, h := crop.Dx(), crop.Dy()
	switch picture {
	case denproto.ProfileAvatar:
		if w < 1 || w-h > 1 || h-w > 1 {
			return media.AnimatedPicture{}, errors.New("A picture is square.")
		}
		side := min(max(w, denproto.MinAvatarSide), denproto.MaxAnimatedAvatarSide)
		return media.AnimatedPicture{Crop: crop, Width: side, Height: side, MaxSize: denproto.MaxAnimatedAvatarSize}, nil
	case denproto.ProfileBanner:
		if h < 1 || w*100 < h*290 || w*100 > h*310 {
			return media.AnimatedPicture{}, errors.New("A banner is three times as wide as it's high.")
		}
		wide := min(max(w, denproto.MinBannerWide), denproto.MaxAnimatedBannerWide) / 3 * 3
		return media.AnimatedPicture{Crop: crop, Width: wide, Height: wide / 3, MaxSize: denproto.MaxAnimatedBannerSize}, nil
	}
	return media.AnimatedPicture{}, fmt.Errorf("A profile has no %q picture.", picture)
}

// fitRefusal says what an emoji's or a badge's GIF came out as at its
// smallest, from an animation or a "video", and what the den takes.
func fitRefusal(picture string, e *media.FitError) error {
	got, most := formatSize(int64(e.Size)), formatSize(int64(e.Max))
	switch picture {
	case animatedBadge:
		return inputError(fmt.Errorf("Even at its smallest, this animation comes out at %s, over the %s a badge can be. Try a shorter one.", got, most))
	case "video":
		return inputError(fmt.Errorf("Even at its smallest, this video comes out at %s as an emoji, over the %s an emoji can be in this den. "+
			"Try a shorter clip.", got, most))
	}
	return inputError(fmt.Errorf("Even at its smallest, this animation comes out at %s, over the %s an emoji can be in this den. "+
		"Try a shorter one.", got, most))
}

// tooLargeFile refuses a file larger than an animated picture is made of.
func tooLargeFile(picture string, size int64) error {
	what := map[string]string{animatedEmoji: "an emoji", animatedBadge: "a badge"}[picture]
	if what == "" {
		what = "a picture"
	}
	return inputError(fmt.Errorf("This file is %s, and Dens makes %s of one of %s at most.", formatSize(size), what,
		formatSize(media.MaxAnimationInput)))
}

// animate makes an animated picture with job, one at a time, and gives
// its turn up however job ends, a panic among them: a turn left taken
// would stop every picture after it until the service started again.
func (m *Manager) animate(ctx context.Context, job func() ([]byte, error)) ([]byte, error) {
	select {
	case m.animating <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-m.animating }()
	return job()
}

// videoKinds says what a video may be to become an emoji.
const videoKinds = "A video can be an emoji as an MP4, MOV or MKV, as phones record them."

// videoEmoji makes a video into an emoji: its frames, which the media
// module decodes whole and upright, made into a GIF fitted to most, the
// most the den takes, and uploads it as UploadAnimated does.
func (m *Manager) videoEmoji(ctx context.Context, c *conn, crop image.Rectangle, name string, data, head []byte, most int,
	replaces string) (Uploaded, error) {
	switch {
	case media.PlayType(head) == "video/webm":
		return Uploaded{}, inputError(errors.New("A WebM can't be an emoji. " + videoKinds))
	case crop != image.Rectangle{}:
		return Uploaded{}, inputError(errors.New("An emoji of a video takes the whole of it."))
	case m.Media == nil:
		return Uploaded{}, inputError(errors.New("Dens can't make an emoji of a video here."))
	}
	gif, err := m.animate(ctx, func() ([]byte, error) {
		v, err := media.ReadVideo(ctx, m.Media, bytes.NewReader(data), denproto.MaxEmojiSide)
		if err != nil {
			return nil, err
		}
		return media.Fit(image.Rect(0, 0, v.Width, v.Height), most, func(p media.AnimatedPicture) ([]byte, error) { return v.GIF(ctx, p) })
	})
	if err != nil {
		return Uploaded{}, m.videoError(err)
	}
	return m.uploadTo(ctx, c, "", name, int64(len(gif)), bytes.NewReader(gif), replaces)
}

// videoError says why a video didn't become an emoji, in numbers where
// it's past a limit.
func (m *Manager) videoError(err error) error {
	var (
		fit   *media.FitError
		large *media.VideoTooLarge
		long  *media.VideoTooLong
		heavy *media.VideoTooHeavy
		job   *ffmpeg.JobError
	)
	switch {
	case errors.As(err, &fit):
		return fitRefusal("video", fit)
	case errors.As(err, &large):
		return inputError(fmt.Errorf("This video is %s, and Dens makes an emoji of one of %s at most. Try a shorter clip.",
			formatSize(large.Size), formatSize(large.Max)))
	case errors.As(err, &long) && long.US > 0:
		return inputError(fmt.Errorf("This video lasts %s, and an emoji's can last %s at most. Try a shorter clip.",
			seconds(long.US, true), seconds(long.Max, false)))
	case errors.As(err, &long):
		return inputError(fmt.Errorf("This video lasts longer than the %s an emoji's can. Try a shorter clip.", seconds(long.Max, false)))
	case errors.As(err, &heavy):
		return inputError(errors.New(heavyRefusal(heavy)))
	case errors.Is(err, media.ErrNoVideo):
		return inputError(errors.New("This file has no video to make an emoji of."))
	case errors.Is(err, media.ErrVideoKind):
		// Its container may be one of those videoKinds names.
		return inputError(errors.New("Dens can't read this video's frames. Try one a phone recorded."))
	case errors.Is(err, media.ErrAnimationTooLarge):
		return inputError(errors.New("This video is too large to make an emoji of. Try a shorter or smaller one."))
	case errors.Is(err, ffmpeg.ErrUnreadable):
		return inputError(errors.New("This video is damaged, or in a form Dens can't read, so it can't be an emoji."))
	case errors.As(err, &job):
		m.log.Warnf("The media module failed on a video for an emoji: %s", job.Reason)
		return inputError(errors.New("Dens couldn't make an emoji of this video. It may be damaged."))
	}
	return err
}

// heavyRefusal says how long a video of a heavy one's size may be, where
// that's less than it lasts.
func heavyRefusal(e *media.VideoTooHeavy) string {
	switch {
	case e.FitsUS < 100_000:
		return "This video is too large to make an emoji of. Try one of a lower resolution."
	case e.US > 0 && e.FitsUS >= e.US:
		return "Dens can't make an emoji of this video in time. Try a shorter or smaller clip."
	}
	at := "At its size"
	if e.Width > 0 && e.Height > 0 {
		at = fmt.Sprintf("At %d by %d", e.Width, e.Height)
	}
	lasts := ""
	if e.US > 0 {
		lasts = ", and this one lasts " + seconds(e.US, true)
	}
	return fmt.Sprintf("%s, a video can be an emoji for %s at most%s. Try a shorter clip.", at, seconds(e.FitsUS, false), lasts)
}

// seconds writes microseconds as seconds to a tenth, rounded up for how
// long a video lasts, so one just past a limit doesn't read as within it,
// and down for a limit.
func seconds(us int64, up bool) string {
	tenths := us / 100_000
	if up && us%100_000 != 0 {
		tenths++
	}
	n := fmt.Sprintf("%d.%d", tenths/10, tenths%10)
	if tenths%10 == 0 {
		n = strconv.FormatInt(tenths/10, 10)
	}
	if n == "1" {
		return "1 second"
	}
	return n + " seconds"
}

// formatSize writes a size as the page's formatSize does (chat/files.jsx),
// so a refusal's numbers read as the page's do: 512 KB, 1.5 MB. Under 10
// of a unit it keeps a tenth, a half rounded up, as toFixed does.
func formatSize(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	units := []string{"KB", "MB", "GB"}
	v := float64(n) / 1024
	i := 0
	for v >= 1024 && i < len(units)-1 {
		v /= 1024
		i++
	}
	if v < 10 {
		tenths := int64(math.Floor(v*10 + 0.5))
		return strings.TrimSuffix(fmt.Sprintf("%d.%d", tenths/10, tenths%10), ".0") + " " + units[i]
	}
	return fmt.Sprintf("%d %s", int64(math.Floor(v+0.5)), units[i])
}
