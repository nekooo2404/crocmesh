package turn

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	DefaultTTL = 5 * time.Minute
	MaxTTL     = 15 * time.Minute
)

var (
	ErrNotConfigured = errors.New("TURN_NOT_CONFIGURED")
	ErrInvalidScope  = errors.New("INVALID_TURN_SCOPE")
)

type Config struct {
	SharedSecret string
	RelayURLs    []string // Allowlisted STUN/TURN URLs (UDP + TCP/TLS)
	TTL          time.Duration
	Now          func() time.Time
}

type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username"`
	Credential string   `json:"credential"`
}

type CredentialBundle struct {
	ICEServers []ICEServer `json:"iceServers"`
	ExpiresAt  time.Time   `json:"expiresAt"`
	ForceRelay bool        `json:"forceRelay,omitempty"`
}

type Issuer struct {
	secret    []byte
	relayURLs []string
	ttl       time.Duration
	now       func() time.Time
}

// NewIssuer creates a short-lived Coturn REST credential issuer (draft-uberti-behave-turn-rest).
// Only allowlisted operator URLs are issued; never exposes static credentials or open relays.
func NewIssuer(cfg Config) (*Issuer, error) {
	if len(cfg.SharedSecret) < 16 || len(cfg.RelayURLs) == 0 {
		return nil, ErrNotConfigured
	}

	cleaned := make([]string, 0, len(cfg.RelayURLs))
	for _, raw := range cfg.RelayURLs {
		u := strings.TrimSpace(raw)
		if !strings.HasPrefix(u, "turn:") && !strings.HasPrefix(u, "turns:") && !strings.HasPrefix(u, "stun:") {
			return nil, fmt.Errorf("%w: unsupported ICE URL scheme", ErrNotConfigured)
		}
		cleaned = append(cleaned, u)
	}

	ttl := cfg.TTL
	if ttl <= 0 || ttl > MaxTTL {
		ttl = DefaultTTL
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	return &Issuer{
		secret:    []byte(cfg.SharedSecret),
		relayURLs: cleaned,
		ttl:       ttl,
		now:       nowFn,
	}, nil
}

func (i *Issuer) Issue(peerScope string, forceRelay bool) (CredentialBundle, error) {
	scope := strings.TrimSpace(peerScope)
	if len(scope) < 4 || len(scope) > 64 || strings.ContainsAny(scope, ": \t\r\n") {
		return CredentialBundle{}, ErrInvalidScope
	}

	expiresAt := i.now().Add(i.ttl).UTC()
	username := fmt.Sprintf("%d:%s", expiresAt.Unix(), scope)

	mac := hmac.New(sha1.New, i.secret)
	mac.Write([]byte(username))
	credential := base64.StdEncoding.EncodeToString(mac.Sum(nil))

	urlsCopy := append([]string(nil), i.relayURLs...)
	return CredentialBundle{
		ICEServers: []ICEServer{
			{
				URLs:       urlsCopy,
				Username:   username,
				Credential: credential,
			},
		},
		ExpiresAt:  expiresAt,
		ForceRelay: forceRelay,
	}, nil
}
