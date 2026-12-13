package denclient

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// parallel runs a test beside the package's others where the run asks
// for it, as scripts/test.sh does on a development machine. CI's jobs
// and -windows don't, and run the package one test at a time.
func parallel(t *testing.T) {
	t.Helper()
	if os.Getenv("DENS_TEST_PARALLEL") != "" {
		t.Parallel()
	}
}

// migrated is a database with every migration applied, made once for the
// test binary, which each test's installs start from a copy of: migrating
// takes a third of a second under the race detector, for each of the
// hundreds of installs the tests make.
var migrated struct {
	once sync.Once
	dir  string
	err  error
}

// MigratedDB opens a database in dir, as the service's first start makes
// one, for the tests of both packages.
func MigratedDB(dir string, log *xlog.Logger) (*sql.DB, error) {
	migrated.once.Do(func() { migrated.dir, migrated.err = migrate() })
	if migrated.err != nil {
		return nil, migrated.err
	}
	data, err := os.ReadFile(filepath.Join(migrated.dir, database.FileName))
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(dir, database.FileName), data, 0o600); err != nil {
		return nil, err
	}
	return database.New(dir, log, build.BuildInfo{DefaultLogLevel: "warn"}, database.RequireCurrentSchema)
}

func migrate() (string, error) {
	dir, err := os.MkdirTemp("", "denclient-db-")
	if err != nil {
		return "", err
	}
	log, err := xlog.New(filepath.Join(dir, "logs"), "error")
	if err != nil {
		return dir, err
	}
	defer log.Close()
	db, err := database.New(filepath.Join(dir, "db"), log, build.BuildInfo{DefaultLogLevel: "warn"}, database.ApplyPendingMigrations)
	if err != nil {
		return dir, err
	}
	// One file, with nothing left in a log beside it.
	err = database.Snapshot(context.Background(), db, filepath.Join(dir, database.FileName))
	return dir, errors.Join(err, db.Close())
}

// DropMigrated removes what MigratedDB made, once the tests are done.
func DropMigrated() error {
	migrated.once.Do(func() {})
	if migrated.dir == "" {
		return nil
	}
	return os.RemoveAll(migrated.dir)
}
