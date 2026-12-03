package den

import (
	"context"
	"database/sql"
	"errors"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// The den's icon: one of the den's named files, as an emoji is, which its
// owner sets from an upload and every member's page draws for the den. Its
// file counts toward the den's space and retention never removes it; it
// goes when the owner sets another or clears it.

// kindIcon is a named file's kind for the den's icon, and iconName the one
// name its row takes: a kind's names are unique, so a den keeps one icon.
const (
	kindIcon = "icon"
	iconName = "icon"
)

// iconChange is the audit log's line for an icon set or cleared: a change
// to the den with no values, since a file's ID tells staff nothing.
func iconChange(s *Session) auditLine {
	return auditLine{kind: denproto.AuditDenUpdated, by: s.MemberID,
		details: denproto.AuditDetails{Changes: []denproto.AuditChange{{Field: "icon"}}}}
}

// loadIcon reads the icon's file into the den's description, as Open
// builds it.
func (d *Den) loadIcon(ctx context.Context) error {
	var file int64
	err := d.db.QueryRowContext(ctx, `SELECT file_id FROM den_named_files WHERE kind = ?`, kindIcon).Scan(&file)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	d.info.Icon = denproto.FormatID(file)
	return nil
}

// dropIcon deletes the den's icon and its file within tx, and returns the
// file's blob, which the caller removes once tx commits, or none for a den
// that had no icon.
func dropIcon(ctx context.Context, tx *sql.Tx) ([][]byte, error) {
	var file int64
	err := tx.QueryRowContext(ctx, `DELETE FROM den_named_files WHERE kind = ? RETURNING file_id`, kindIcon).Scan(&file)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return deleteFiles(ctx, tx, `id = ?`, file)
}

// SetIcon makes one of the owner's uploads waiting to be used the den's
// icon, in place of the one it had, whose file goes. The upload must be a
// still PNG, JPEG or WebP, square, within an icon's sides and size.
func (d *Den) SetIcon(ctx context.Context, s *Session, req denproto.IconRequest) (denproto.Den, error) {
	if s.Role != denproto.RoleOwner {
		return denproto.Den{}, forbidden("only the owner changes the den's icon")
	}
	fid, err := denproto.ParseID(req.FileID)
	if err != nil {
		return denproto.Den{}, invalid("file_id: no such upload waiting to be used")
	}
	// The den's description changes, as Update changes it.
	d.update.Lock()
	defer d.update.Unlock()
	info, ok := d.Info()
	if !ok {
		return denproto.Den{}, errors.New("the den hasn't been created")
	}
	now := d.now()
	var blobs [][]byte
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var typ string
		var w, h sql.NullInt64
		var size int64
		var animated bool
		err := tx.QueryRowContext(ctx, `SELECT type, width, height, size, animated FROM den_files
			WHERE id = ? AND uploader_id = ? AND sealed = 0 AND replaces IS NULL AND created_at > ? AND `+unused,
			fid, s.MemberID, now.Add(-uploadExpiry).UnixMilli()).Scan(&typ, &w, &h, &size, &animated)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid("file_id: no such upload waiting to be used")
		}
		if err != nil {
			return err
		}
		if err := denproto.CheckIcon(typ, int(w.Int64), int(h.Int64), size, animated); err != nil {
			return invalid("file_id: %v", err)
		}
		if blobs, err = dropIcon(ctx, tx); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO den_named_files (kind, name, file_id, added_by, added_at) VALUES (?, ?, ?, ?, ?)`,
			kindIcon, iconName, fid, s.MemberID, now.UnixMilli()); err != nil {
			return err
		}
		return d.audit(ctx, tx, iconChange(s))
	})
	if err != nil {
		return denproto.Den{}, err
	}
	d.audited()
	d.files.remove(blobs)
	info.Icon = denproto.FormatID(fid)
	d.mu.Lock()
	d.info = &info
	d.mu.Unlock()
	d.log.Infof("Member %d set the den's icon to file %d", s.MemberID, fid)
	return info, d.Hub.Publish(denproto.EventDenUpdated, info, Everyone)
}

// ClearIcon removes the den's icon, and its file, at its owner's word. A
// den with no icon stays as it is, and tells no one.
func (d *Den) ClearIcon(ctx context.Context, s *Session) error {
	if s.Role != denproto.RoleOwner {
		return forbidden("only the owner changes the den's icon")
	}
	d.update.Lock()
	defer d.update.Unlock()
	info, ok := d.Info()
	if !ok {
		return errors.New("the den hasn't been created")
	}
	var blobs [][]byte
	err := d.tx(ctx, func(tx *sql.Tx) error {
		var err error
		if blobs, err = dropIcon(ctx, tx); err != nil || len(blobs) == 0 {
			return err
		}
		return d.audit(ctx, tx, iconChange(s))
	})
	if err != nil || len(blobs) == 0 {
		return err
	}
	d.audited()
	d.files.remove(blobs)
	info.Icon = ""
	d.mu.Lock()
	d.info = &info
	d.mu.Unlock()
	d.log.Infof("Member %d cleared the den's icon", s.MemberID)
	return d.Hub.Publish(denproto.EventDenUpdated, info, Everyone)
}
