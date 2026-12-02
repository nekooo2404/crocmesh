package turn

import (
	"strings"
	"testing"
	"time"
)

func TestTURNCredentialIssuer(t *testing.T) {
	fixedNow := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)

	// Reject weak secret or invalid URL scheme.
	if _, err := NewIssuer(Config{SharedSecret: "short", RelayURLs: []string{"turn:relay.example:3478"}}); err == nil {
		t.Fatalf("expected error for weak secret")
	}
	if _, err := NewIssuer(Config{SharedSecret: "strong-turn-secret-0123456789", RelayURLs: []string{"http://evil.example"}}); err == nil {
		t.Fatalf("expected error for non-ICE URL scheme")
	}

	issuer, err := NewIssuer(Config{
		SharedSecret: "strong-turn-secret-0123456789",
		RelayURLs: []string{
			"turn:turn.example.com:3478?transport=udp",
			"turn:turn.example.com:3478?transport=tcp",
			"turns:turn.example.com:5349?transport=tcp",
		},
		TTL: 30 * time.Minute, // exceeds MaxTTL -> clamped to DefaultTTL (5m)
		Now: func() time.Time { return fixedNow },
	})
	if err != nil {
		t.Fatalf("NewIssuer: %v", err)
	}

	bundle, err := issuer.Issue("peer_abc123", true)
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	if !bundle.ForceRelay {
		t.Fatalf("expected ForceRelay=true")
	}
	if !bundle.ExpiresAt.Equal(fixedNow.Add(DefaultTTL)) {
		t.Fatalf("expected TTL clamped to %v, got %v", fixedNow.Add(DefaultTTL), bundle.ExpiresAt)
	}
	if len(bundle.ICEServers) != 1 || len(bundle.ICEServers[0].URLs) != 3 {
		t.Fatalf("unexpected ICE servers: %+v", bundle.ICEServers)
	}
	if !strings.HasSuffix(bundle.ICEServers[0].Username, ":peer_abc123") {
		t.Fatalf("unexpected username: %s", bundle.ICEServers[0].Username)
	}
	if bundle.ICEServers[0].Credential == "" {
		t.Fatalf("expected non-empty HMAC credential")
	}

	if _, err := issuer.Issue("bad:scope", false); err != ErrInvalidScope {
		t.Fatalf("expected ErrInvalidScope, got %v", err)
	}
}
