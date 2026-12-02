package signaling

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"
)

const (
	ProtocolVersion        = 1
	MaxSignalPayloadBytes  = 32 * 1024
	DefaultMaxRooms        = 256
	DefaultMaxPeersPerRoom = 16
	DefaultRoomTTL         = 15 * time.Minute
	DefaultMaxInboxPerPeer = 64
)

var (
	ErrRoomNotFound     = errors.New("ROOM_NOT_FOUND")
	ErrRoomExpired      = errors.New("INVITE_EXPIRED")
	ErrRoomFull         = errors.New("ROOM_FULL")
	ErrMaxRoomsReached  = errors.New("QUOTA_EXCEEDED")
	ErrAuthFailed       = errors.New("AUTH_FAILED")
	ErrPeerNotFound     = errors.New("PEER_NOT_FOUND")
	ErrPeerNotApproved  = errors.New("PEER_NOT_APPROVED")
	ErrInvalidMessage   = errors.New("INVALID_MESSAGE")
	ErrReplayOrStaleSeq = errors.New("STALE_SEQUENCE")
	ErrInboxFull        = errors.New("INBOX_FULL")
)

type PeerStatus string

const (
	PeerPending  PeerStatus = "pending"
	PeerApproved PeerStatus = "approved"
	PeerRejected PeerStatus = "rejected"
)

type SignalType string

const (
	SignalOffer       SignalType = "offer"
	SignalAnswer      SignalType = "answer"
	SignalICE         SignalType = "ice"
	SignalAuthInit    SignalType = "auth-init"
	SignalAuthConfirm SignalType = "auth-confirm"
	SignalRouteUpdate SignalType = "route-update"
	SignalLeave       SignalType = "leave"
)

func isValidSignalType(t SignalType) bool {
	switch t {
	case SignalOffer, SignalAnswer, SignalICE, SignalAuthInit, SignalAuthConfirm, SignalRouteUpdate, SignalLeave:
		return true
	default:
		return false
	}
}

type Envelope struct {
	Version int             `json:"v"`
	Type    SignalType      `json:"type"`
	RoomID  string          `json:"roomId"`
	From    string          `json:"from"`
	To      string          `json:"to"`
	Epoch   uint32          `json:"epoch"`
	Seq     uint64          `json:"seq"`
	Payload json.RawMessage `json:"payload"`
}

type CreateRoomResult struct {
	RoomID    string    `json:"roomId"`
	SenderID  string    `json:"senderId"`
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type JoinRoomResult struct {
	RoomID    string     `json:"roomId"`
	PeerID    string     `json:"peerId"`
	SenderID  string     `json:"senderId"`
	Token     string     `json:"token"`
	Status    PeerStatus `json:"status"`
	ExpiresAt time.Time  `json:"expiresAt"`
}

type PeerSummary struct {
	PeerID string     `json:"peerId"`
	Label  string     `json:"label"`
	Status PeerStatus `json:"status"`
}

type seqKey struct {
	from string
	to   string
}

type seqCursor struct {
	epoch uint32
	seq   uint64
}

type peerRecord struct {
	id        string
	label     string
	tokenHash [32]byte
	status    PeerStatus
	inbox     []Envelope
}

type roomRecord struct {
	id                 string
	senderID           string
	senderTokenHash    [32]byte
	admissionTokenHash [32]byte
	maxPeers           int
	expiresAt          time.Time
	senderInbox        []Envelope
	peers              map[string]*peerRecord
	cursors            map[seqKey]seqCursor
}

type StoreConfig struct {
	MaxRooms        int
	MaxPeersPerRoom int
	DefaultTTL      time.Duration
	MaxInboxPerPeer int
	Now             func() time.Time
}

type Store struct {
	mu              sync.Mutex
	maxRooms        int
	maxPeersPerRoom int
	defaultTTL      time.Duration
	maxInboxPerPeer int
	now             func() time.Time
	rooms           map[string]*roomRecord
}

func NewStore(cfg StoreConfig) *Store {
	if cfg.MaxRooms <= 0 {
		cfg.MaxRooms = DefaultMaxRooms
	}
	if cfg.MaxPeersPerRoom <= 0 {
		cfg.MaxPeersPerRoom = DefaultMaxPeersPerRoom
	}
	if cfg.DefaultTTL <= 0 {
		cfg.DefaultTTL = DefaultRoomTTL
	}
	if cfg.MaxInboxPerPeer <= 0 {
		cfg.MaxInboxPerPeer = DefaultMaxInboxPerPeer
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Store{
		maxRooms:        cfg.MaxRooms,
		maxPeersPerRoom: cfg.MaxPeersPerRoom,
		defaultTTL:      cfg.DefaultTTL,
		maxInboxPerPeer: cfg.MaxInboxPerPeer,
		now:             cfg.Now,
		rooms:           make(map[string]*roomRecord),
	}
}

func randomHex(numBytes int) (string, error) {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func hashToken(token string) [32]byte {
	return sha256.Sum256([]byte(token))
}

func tokenMatches(expected [32]byte, provided string) bool {
	if provided == "" {
		return false
	}
	actual := hashToken(provided)
	return subtle.ConstantTimeCompare(expected[:], actual[:]) == 1
}

func (s *Store) pruneExpiredLocked(now time.Time) {
	for id, room := range s.rooms {
		if !now.Before(room.expiresAt) {
			delete(s.rooms, id)
		}
	}
}

func (s *Store) CreateRoom(admissionToken string, maxPeers int, ttl time.Duration) (CreateRoomResult, error) {
	if len(admissionToken) < 16 {
		return CreateRoomResult{}, fmt.Errorf("%w: admission token too short", ErrInvalidMessage)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	s.pruneExpiredLocked(now)

	if len(s.rooms) >= s.maxRooms {
		return CreateRoomResult{}, ErrMaxRoomsReached
	}

	if maxPeers <= 0 || maxPeers > s.maxPeersPerRoom {
		maxPeers = s.maxPeersPerRoom
	}
	if ttl <= 0 || ttl > 2*time.Hour {
		ttl = s.defaultTTL
	}

	roomID, err := randomHex(16)
	if err != nil {
		return CreateRoomResult{}, err
	}
	senderID, err := randomHex(12)
	if err != nil {
		return CreateRoomResult{}, err
	}
	senderToken, err := randomHex(24)
	if err != nil {
		return CreateRoomResult{}, err
	}

	expiresAt := now.Add(ttl)
	s.rooms[roomID] = &roomRecord{
		id:                 roomID,
		senderID:           "snd_" + senderID,
		senderTokenHash:    hashToken(senderToken),
		admissionTokenHash: hashToken(admissionToken),
		maxPeers:           maxPeers,
		expiresAt:          expiresAt,
		peers:              make(map[string]*peerRecord),
		cursors:            make(map[seqKey]seqCursor),
	}

	return CreateRoomResult{
		RoomID:    roomID,
		SenderID:  "snd_" + senderID,
		Token:     senderToken,
		ExpiresAt: expiresAt,
	}, nil
}

func (s *Store) JoinRoom(roomID, admissionToken, label string) (JoinRoomResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	room, err := s.getActiveRoomLocked(roomID, now)
	if err != nil {
		return JoinRoomResult{}, err
	}

	if !tokenMatches(room.admissionTokenHash, admissionToken) {
		return JoinRoomResult{}, ErrAuthFailed
	}

	activePeers := 0
	for _, p := range room.peers {
		if p.status != PeerRejected {
			activePeers++
		}
	}
	if activePeers >= room.maxPeers {
		return JoinRoomResult{}, ErrRoomFull
	}

	peerRaw, err := randomHex(12)
	if err != nil {
		return JoinRoomResult{}, err
	}
	peerToken, err := randomHex(24)
	if err != nil {
		return JoinRoomResult{}, err
	}

	peerID := "peer_" + peerRaw
	if len(label) > 64 {
		label = label[:64]
	}

	room.peers[peerID] = &peerRecord{
		id:        peerID,
		label:     label,
		tokenHash: hashToken(peerToken),
		status:    PeerPending,
	}

	return JoinRoomResult{
		RoomID:    roomID,
		PeerID:    peerID,
		SenderID:  room.senderID,
		Token:     peerToken,
		Status:    PeerPending,
		ExpiresAt: room.expiresAt,
	}, nil
}

func (s *Store) ListPeers(roomID, senderToken string) ([]PeerSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, err := s.getActiveRoomLocked(roomID, s.now())
	if err != nil {
		return nil, err
	}
	if !tokenMatches(room.senderTokenHash, senderToken) {
		return nil, ErrAuthFailed
	}

	out := make([]PeerSummary, 0, len(room.peers))
	for _, p := range room.peers {
		out = append(out, PeerSummary{
			PeerID: p.id,
			Label:  p.label,
			Status: p.status,
		})
	}
	return out, nil
}

func (s *Store) SetPeerDecision(roomID, senderToken, peerID string, approve bool) (PeerStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, err := s.getActiveRoomLocked(roomID, s.now())
	if err != nil {
		return "", err
	}
	if !tokenMatches(room.senderTokenHash, senderToken) {
		return "", ErrAuthFailed
	}

	peer, ok := room.peers[peerID]
	if !ok {
		return "", ErrPeerNotFound
	}

	if approve {
		peer.status = PeerApproved
	} else {
		peer.status = PeerRejected
		peer.inbox = nil
	}
	return peer.status, nil
}

func (s *Store) RelaySignal(roomID, bearerToken string, env Envelope) error {
	if env.Version != ProtocolVersion || !isValidSignalType(env.Type) {
		return ErrInvalidMessage
	}
	if env.To == "" || len(env.Payload) > MaxSignalPayloadBytes {
		return ErrInvalidMessage
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	room, err := s.getActiveRoomLocked(roomID, s.now())
	if err != nil {
		return err
	}

	// Derive authoritative sender identity from bearerToken; never trust client-supplied env.From.
	fromID, isSender, err := authenticateMemberLocked(room, bearerToken)
	if err != nil {
		return err
	}

	// Validate destination membership and approval.
	var targetInbox *[]Envelope
	if env.To == room.senderID {
		if isSender {
			return ErrInvalidMessage
		}
		targetInbox = &room.senderInbox
	} else {
		destPeer, ok := room.peers[env.To]
		if !ok {
			return ErrPeerNotFound
		}
		if destPeer.status != PeerApproved {
			return ErrPeerNotApproved
		}
		if env.To == fromID {
			return ErrInvalidMessage
		}
		targetInbox = &destPeer.inbox
	}

	// Enforce monotonically increasing (epoch, seq) per (from, to) to block replays.
	key := seqKey{from: fromID, to: env.To}
	if prev, exists := room.cursors[key]; exists {
		if env.Epoch < prev.epoch || (env.Epoch == prev.epoch && env.Seq <= prev.seq) {
			return ErrReplayOrStaleSeq
		}
	}
	if env.Epoch == 0 || env.Seq == 0 {
		return ErrInvalidMessage
	}

	if len(*targetInbox) >= s.maxInboxPerPeer {
		return ErrInboxFull
	}

	room.cursors[key] = seqCursor{epoch: env.Epoch, seq: env.Seq}
	stamped := Envelope{
		Version: ProtocolVersion,
		Type:    env.Type,
		RoomID:  roomID,
		From:    fromID,
		To:      env.To,
		Epoch:   env.Epoch,
		Seq:     env.Seq,
		Payload: append(json.RawMessage(nil), env.Payload...),
	}
	*targetInbox = append(*targetInbox, stamped)
	return nil
}

func (s *Store) PollSignals(roomID, bearerToken string) ([]Envelope, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, err := s.getActiveRoomLocked(roomID, s.now())
	if err != nil {
		return nil, err
	}

	fromID, isSender, err := authenticateMemberLocked(room, bearerToken)
	if err != nil {
		return nil, err
	}

	if isSender {
		out := room.senderInbox
		room.senderInbox = nil
		return out, nil
	}

	peer := room.peers[fromID]
	out := peer.inbox
	peer.inbox = nil
	return out, nil
}

func (s *Store) LeaveRoom(roomID, bearerToken string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, err := s.getActiveRoomLocked(roomID, s.now())
	if err != nil {
		return err
	}

	if tokenMatches(room.senderTokenHash, bearerToken) {
		delete(s.rooms, roomID)
		return nil
	}

	for id, peer := range room.peers {
		if tokenMatches(peer.tokenHash, bearerToken) {
			delete(room.peers, id)
			return nil
		}
	}
	return ErrAuthFailed
}

func (s *Store) getActiveRoomLocked(roomID string, now time.Time) (*roomRecord, error) {
	room, ok := s.rooms[roomID]
	if !ok {
		return nil, ErrRoomNotFound
	}
	if !now.Before(room.expiresAt) {
		delete(s.rooms, roomID)
		return nil, ErrRoomExpired
	}
	return room, nil
}

func authenticateMemberLocked(room *roomRecord, bearerToken string) (string, bool, error) {
	if tokenMatches(room.senderTokenHash, bearerToken) {
		return room.senderID, true, nil
	}
	for id, peer := range room.peers {
		if tokenMatches(peer.tokenHash, bearerToken) {
			if peer.status != PeerApproved {
				return "", false, ErrPeerNotApproved
			}
			return id, false, nil
		}
	}
	return "", false, ErrAuthFailed
}
