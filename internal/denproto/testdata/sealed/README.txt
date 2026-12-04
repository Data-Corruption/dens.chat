What a Dens seals in a DM and in notes, across versions. Go tests read the
two JSON files. The two .txt files are Go test files that ran in a checkout
of the v1.17.0 tag, kept here under another ending since a file ending in
_test.go is this tree's own test. Each ran under go1.26.7, go.mod's Go at the
tag.

v1.17.0.json
    Made by v1.17.0-generate_test.go.txt: alice and bob on a v1.17.0 den,
    v1.17.0's Dens sealing what they send. Their DM: a message edited and
    ticked, a reply to it, a forward from a channel, a photo, and each
    member's reactions. Bob's notes: a note, a reply to it, and a forward
    from the DM. It holds what the den then listed of each place to bob, the
    DM's key as his copy opens, his seal, which makes the notes' key, and
    each message as his v1.17.0 Dens gave it to the page. The den, its
    members, the seal and the key were that run's own.

        W=<a directory that doesn't exist yet>
        git worktree add --detach "$W" v1.17.0
        cp internal/denproto/testdata/sealed/v1.17.0-generate_test.go.txt \
            "$W/internal/denclient/sealedfixture_test.go"
        GOTOOLCHAIN=go1.26.7 DENS_SEALED_FIXTURE="$PWD/internal/denproto/testdata/sealed/v1.17.0.json" \
            go -C "$W" test -count=1 -run TestWriteSealedFixture -v ./internal/denclient

    Every run makes a den, keys and nonces of its own, so the file comes out
    as other bytes each time. Read by TestOpensWhatV1170Sealed in
    internal/denproto, and by TestReadsWhatV1170Sealed and
    TestAnOlderDensEditDropsAReplysTarget in internal/denclient.

reply-ref.json
    Messages this Dens seals, which say inside the seal what they reply to
    (reply_ref), and what each seals: a reply, a message that replies to
    nothing, a reply with a file at a later revision, and a forward.
    Written by this tree, as other bytes each time:

        go test ./internal/denproto -run TestV1170ReadsAReplysTarget -args -update

    Read by TestV1170ReadsAReplysTarget, with v1.17.0's payload struct copied
    into the test, and once by v1.17.0's own OpenDMMessage, in
    v1.17.0-read_test.go.txt:

        cp internal/denproto/testdata/sealed/v1.17.0-read_test.go.txt \
            "$W/internal/denproto/replyref_read_test.go"
        GOTOOLCHAIN=go1.26.7 DENS_REPLY_REF_FIXTURE="$PWD/internal/denproto/testdata/sealed/reply-ref.json" \
            go -C "$W" test -count=1 -run TestReadReplyRefFixture -v ./internal/denproto
        git worktree remove --force "$W"

    For the file as it is here (SHA-256 with LF line endings
    4c72478f5f4f37e25d4dc11ccea4a92c93a163a1d96559e7b1e9a3c9043c372c), on
    2026-12-03, that printed:

        === RUN   TestReadReplyRefFixture
            replyref_read_test.go:72: v1.17.0 opens a reply, reply_ref {"author":"1","nonce":"pTTx8oBYFqNPgXvnc1T8iQ"}: "eight works <for me> & mine", 0 files, forwarded false
            replyref_read_test.go:72: v1.17.0 opens a message that replies to nothing, reply_ref {}: "the plan:\n[ ] tent", 0 files, forwarded false
            replyref_read_test.go:72: v1.17.0 opens a reply with a file, edited, reply_ref {"author":"1","nonce":"pTTx8oBYFqNPgXvnc1T8iQ"}: "the map", 1 files, forwarded false
            replyref_read_test.go:72: v1.17.0 opens a forward, which replies to nothing, reply_ref {}: "the trailhead is past the bridge", 0 files, forwarded true
        --- PASS: TestReadReplyRefFixture (0.00s)
        PASS
        ok  	github.com/Data-Corruption/dens.chat/internal/denproto	0.003s

    Written again, the file needs that run again, and its result here.
