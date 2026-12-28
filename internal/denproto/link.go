package denproto

import (
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"errors"

	"golang.org/x/crypto/chacha20poly1305"
)

// Linking a new device by one code.
//
// The device that's in makes a secret and shows it, as a code to scan or
// type, and the den never sees it. Both devices derive a ticket from it,
// which the den takes in the den password's place, once. They then run the
// exchange that approves any device, and mix the secret into its key: a
// den in the middle has an exchange with each and the link key of neither,
// so nobody compares digits. The new device proves the secret in its
// reveal, before the other's member is asked to allow it, so nothing is
// ever sealed under a key the den could try secrets against at leisure.

const (
	linkTicketContext   = "dens-link-ticket-v1"
	linkKeyContext      = "dens-link-v1"
	linkConfirmContext  = "dens-link-confirm-v1"
	linkOpenContext     = "dens-link-open-v1"
	linkExchangeContext = "dens-exchange-link-v1"
)

const (
	// LinkSecretSize is a code's secret: 80 bits, as a recovery code, and
	// written as one.
	LinkSecretSize = RecoveryCodeSize
	// LinkTicketSize is the size of a ticket and of its hash, and
	// LinkConfirmSize that of a new device's proof of the secret.
	LinkTicketSize  = 32
	LinkConfirmSize = sha256.Size
)

var errLinkSecret = errors.New("a code's secret is 16 letters and digits")

// LinkTicket is what a den takes in the password's place for a secret. Its
// hash opens a link there; the ticket spends it.
func LinkTicket(secret, denID []byte) (Bytes, error) {
	if len(secret) != LinkSecretSize {
		return nil, errLinkSecret
	}
	return hkdf.Key(sha256.New, secret, denID, linkTicketContext, LinkTicketSize)
}

// LinkOpenMessage is what a device signs to open a link: "dens-link-open-v1"
// ‖ den_id ‖ key_id ‖ nonce ‖ the ticket's hash.
func LinkOpenMessage(denID, keyID, nonce, ticketHash []byte) []byte {
	return join([]byte(linkOpenContext), denID, keyID, nonce, ticketHash)
}

// LinkExchangeContext names the exchange that links a new device, by its
// key ID there: it doesn't know its member's username yet.
func LinkExchangeContext(denID, keyID []byte) []byte {
	return join([]byte(linkExchangeContext), denID, keyID)
}

// LinkKey mixes the secret into an exchange's key. What it makes takes the
// exchange key's place in the handover and the carry.
func LinkKey(exchangeKey, secret []byte) (Bytes, error) {
	if len(exchangeKey) != DMKeySize || Equal(exchangeKey, make([]byte, DMKeySize)) {
		return nil, errors.New("a link key comes from an exchange's key")
	}
	if len(secret) != LinkSecretSize {
		return nil, errLinkSecret
	}
	ikm := join(exchangeKey, secret)
	defer clear(ikm)
	return hkdf.Key(sha256.New, ikm, nil, linkKeyContext, chacha20poly1305.KeySize)
}

// LinkConfirm is the new device's proof that it holds the secret, over the
// name it goes by, so the name its member's asked about is its own word.
func LinkConfirm(linkKey []byte, label string) (Bytes, error) {
	k, err := hkdf.Key(sha256.New, linkKey, nil, linkConfirmContext, sha256.Size)
	if err != nil {
		return nil, err
	}
	defer clear(k)
	h := hmac.New(sha256.New, k)
	h.Write([]byte(label))
	return h.Sum(nil), nil
}

// LinkOpenRequest opens a link from one of the member's devices, which
// proves its own key over it: a session's token alone adds no device.
type LinkOpenRequest struct {
	TicketHash Bytes `json:"ticket_hash"`
	Nonce      Bytes `json:"nonce"`
	Proof      Bytes `json:"proof"`
}

type LinkOpened struct {
	ExpiresAt int64 `json:"expires_at"`
}

// LinkStatus is where a link stands, for the device that opened it.
// Version grows with each change, from 0 while nobody spent its ticket;
// Request comes with the sign-in that did.
type LinkStatus struct {
	Version int64          `json:"version"`
	Status  string         `json:"status"`
	Request *DeviceRequest `json:"request,omitempty"`
}

// LinkLoginRequest signs in on a new device with a ticket.
type LinkLoginRequest struct {
	Ticket      Bytes         `json:"ticket"`
	PublicKey   Bytes         `json:"public_key"`
	DeviceLabel string        `json:"device_label"`
	Nonce       Bytes         `json:"nonce"`
	Proof       Bytes         `json:"proof"`
	Offer       ExchangeOffer `json:"offer"`
}
