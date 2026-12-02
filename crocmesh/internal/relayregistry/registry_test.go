package relayregistry

import (
	"testing"
	"time"
)

func TestMultiRelayRegistrySelectionCircuitBreakerAndFailover(t *testing.T) {
	now := time.Date(2026, 12, 2, 11, 0, 0, 0, time.UTC)
	reg, err := NewRegistry(
		[]RelayConfig{
			{ID: "relay-sg", Addr: "sg.relay.example:9009", Region: "ap-se", Capacity: 100},
			{ID: "relay-jp", Addr: "jp.relay.example:9009", Region: "ap-ne", Capacity: 100},
		},
		RegistryOptions{
			FailureThreshold: 2,
			CircuitCooldown:  30 * time.Second,
			Now:              func() time.Time { return now },
		},
	)
	if err != nil {
		t.Fatalf("NewRegistry: %v", err)
	}

	// Non-allowlisted relay probe must be rejected (no SSRF / dynamic injection).
	if err := reg.RecordProbe("evil-relay", true, 1, 0); err != ErrRelayNotAllowed {
		t.Fatalf("expected ErrRelayNotAllowed, got %v", err)
	}

	// Update RTTs: relay-sg faster (20ms) than relay-jp (60ms).
	_ = reg.RecordProbe("relay-sg", true, 20, 10)
	_ = reg.RecordProbe("relay-jp", true, 60, 5)

	dec, err := reg.SelectRelay(1, "")
	if err != nil {
		t.Fatalf("SelectRelay: %v", err)
	}
	if dec.Relay.ID != "relay-sg" || dec.Epoch != 1 {
		t.Fatalf("expected relay-sg epoch 1, got %+v", dec)
	}

	// Kill relay-sg -> failover must increment epoch to 2 and pick relay-jp deterministically.
	failover, err := reg.PlanFailover("relay-sg", 1)
	if err != nil {
		t.Fatalf("PlanFailover: %v", err)
	}
	if failover.Relay.ID != "relay-jp" || failover.Epoch != 2 {
		t.Fatalf("expected relay-jp epoch 2, got %+v", failover)
	}

	// Second failure opens circuit on relay-sg; if relay-jp also fails -> ErrNoHealthyRelay.
	_ = reg.RecordProbe("relay-sg", false, 0, -1)
	_ = reg.RecordProbe("relay-jp", false, 0, -1)
	if _, err := reg.SelectRelay(3, ""); err != ErrNoHealthyRelay {
		t.Fatalf("expected ErrNoHealthyRelay, got %v", err)
	}

	// After cooldown + successful probe, relay-sg recovers cleanly.
	now = now.Add(31 * time.Second)
	_ = reg.RecordProbe("relay-sg", true, 25, 0)
	recovered, err := reg.SelectRelay(3, "")
	if err != nil || recovered.Relay.ID != "relay-sg" {
		t.Fatalf("expected relay-sg recovery, got %+v err=%v", recovered, err)
	}
}
