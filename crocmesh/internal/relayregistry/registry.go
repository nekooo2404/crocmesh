package relayregistry

import (
	"errors"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrInvalidRelay    = errors.New("INVALID_RELAY_CONFIG")
	ErrRelayNotAllowed = errors.New("RELAY_NOT_ALLOWLISTED")
	ErrNoHealthyRelay  = errors.New("RELAY_UNAVAILABLE")
)

type RelayConfig struct {
	ID       string
	Addr     string
	Region   string
	Capacity int
}

type RelayState struct {
	ID                  string    `json:"id"`
	Addr                string    `json:"addr"`
	Region              string    `json:"region"`
	Capacity            int       `json:"capacity"`
	ActiveSessions      int       `json:"activeSessions"`
	RTTMs               int       `json:"rttMs"`
	Healthy             bool      `json:"healthy"`
	ConsecutiveFailures int       `json:"consecutiveFailures"`
	CircuitOpenUntil    time.Time `json:"circuitOpenUntil,omitempty"`
	LastProbedAt        time.Time `json:"lastProbedAt,omitempty"`
}

type RouteDecision struct {
	Epoch   uint32     `json:"epoch"`
	Relay   RelayState `json:"relay"`
	Reason  string     `json:"reason"`
	Attempt int        `json:"attempt"`
}

type RegistryOptions struct {
	FailureThreshold int
	CircuitCooldown  time.Duration
	Now              func() time.Time
}

type Registry struct {
	mu               sync.Mutex
	relays           map[string]*RelayState
	failureThreshold int
	circuitCooldown  time.Duration
	now              func() time.Time
}

// NewRegistry creates an allowlist-only multi-relay registry (no SSRF / arbitrary destinations).
func NewRegistry(allowlist []RelayConfig, opts RegistryOptions) (*Registry, error) {
	if len(allowlist) == 0 {
		return nil, ErrInvalidRelay
	}
	if opts.FailureThreshold <= 0 {
		opts.FailureThreshold = 3
	}
	if opts.CircuitCooldown <= 0 {
		opts.CircuitCooldown = 30 * time.Second
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}

	relays := make(map[string]*RelayState, len(allowlist))
	for _, cfg := range allowlist {
		id := strings.TrimSpace(cfg.ID)
		addr := strings.TrimSpace(cfg.Addr)
		if id == "" || addr == "" || strings.ContainsAny(addr, " \t\r\n/@") {
			return nil, ErrInvalidRelay
		}
		if _, dup := relays[id]; dup {
			return nil, ErrInvalidRelay
		}
		capVal := cfg.Capacity
		if capVal <= 0 {
			capVal = 100
		}
		relays[id] = &RelayState{
			ID:       id,
			Addr:     addr,
			Region:   strings.TrimSpace(cfg.Region),
			Capacity: capVal,
			RTTMs:    50,
			Healthy:  true,
		}
	}

	return &Registry{
		relays:           relays,
		failureThreshold: opts.FailureThreshold,
		circuitCooldown:  opts.CircuitCooldown,
		now:              opts.Now,
	}, nil
}

// RecordProbe updates health, RTT, active load, and circuit breaker state for an allowlisted relay.
func (r *Registry) RecordProbe(relayID string, ok bool, rttMs int, activeSessions int) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	node, exists := r.relays[relayID]
	if !exists {
		return ErrRelayNotAllowed
	}

	now := r.now()
	node.LastProbedAt = now
	if activeSessions >= 0 {
		node.ActiveSessions = activeSessions
	}

	if ok {
		if rttMs >= 0 {
			node.RTTMs = rttMs
		}
		node.Healthy = true
		node.ConsecutiveFailures = 0
		node.CircuitOpenUntil = time.Time{}
		return nil
	}

	node.ConsecutiveFailures++
	node.Healthy = false
	if node.ConsecutiveFailures >= r.failureThreshold {
		node.CircuitOpenUntil = now.Add(r.circuitCooldown)
	}
	return nil
}

// SelectRelay deterministically picks the best healthy allowlisted relay (lowest RTT, then load, then ID).
func (r *Registry) SelectRelay(epoch uint32, excludeID string) (RouteDecision, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	candidates := make([]RelayState, 0, len(r.relays))

	for _, node := range r.relays {
		if node.ID == excludeID {
			continue
		}
		if !node.CircuitOpenUntil.IsZero() && now.Before(node.CircuitOpenUntil) {
			continue
		}
		if !node.Healthy && node.CircuitOpenUntil.IsZero() {
			continue
		}
		if node.ActiveSessions >= node.Capacity {
			continue
		}
		candidates = append(candidates, *node)
	}

	if len(candidates) == 0 {
		return RouteDecision{}, ErrNoHealthyRelay
	}

	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].RTTMs != candidates[j].RTTMs {
			return candidates[i].RTTMs < candidates[j].RTTMs
		}
		loadI := float64(candidates[i].ActiveSessions) / float64(candidates[i].Capacity)
		loadJ := float64(candidates[j].ActiveSessions) / float64(candidates[j].Capacity)
		if loadI != loadJ {
			return loadI < loadJ
		}
		return candidates[i].ID < candidates[j].ID
	})

	return RouteDecision{
		Epoch:   epoch,
		Relay:   candidates[0],
		Reason:  "lowest_rtt_healthy",
		Attempt: 1,
	}, nil
}

// PlanFailover marks failedRelayID unhealthy, increments route epoch, and selects a replacement relay.
func (r *Registry) PlanFailover(failedRelayID string, currentEpoch uint32) (RouteDecision, error) {
	if err := r.RecordProbe(failedRelayID, false, 0, -1); err != nil {
		return RouteDecision{}, err
	}
	decision, err := r.SelectRelay(currentEpoch+1, failedRelayID)
	if err != nil {
		return RouteDecision{}, err
	}
	decision.Reason = "failover_after_relay_loss"
	return decision, nil
}
