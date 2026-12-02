package signaling

import (
	"bytes"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestADR010HKDFTranscriptBindingVectors(t *testing.T) {
	ikm, err := hex.DecodeString("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
	if err != nil {
		t.Fatalf("decode ikm: %v", err)
	}

	transcript := "crocmesh/1|room_vec01|sender_01|peer_01|1|fp_s|fp_p|ns_01|np_01"
	salt := sha256.Sum256([]byte(transcript))

	authKey, err := hkdf.Key(sha256.New, ikm, salt[:], "crocmesh/1/auth-confirm", 32)
	if err != nil {
		t.Fatalf("derive authConfirmKey: %v", err)
	}
	s2pKey, err := hkdf.Key(sha256.New, ikm, salt[:], "crocmesh/1/s2p-data", 32)
	if err != nil {
		t.Fatalf("derive s2pKey: %v", err)
	}
	p2sKey, err := hkdf.Key(sha256.New, ikm, salt[:], "crocmesh/1/p2s-data", 32)
	if err != nil {
		t.Fatalf("derive p2sKey: %v", err)
	}

	// Domain separation invariant: distinct purposes MUST yield distinct keys.
	if bytes.Equal(authKey, s2pKey) || bytes.Equal(s2pKey, p2sKey) || bytes.Equal(authKey, p2sKey) {
		t.Fatalf("domain-separated keys collided")
	}

	// MITM / SDP tampering invariant: mutating a single character in DTLS fingerprint MUST change authConfirmKey.
	tamperedTranscript := "crocmesh/1|room_vec01|sender_01|peer_01|1|fp_X|fp_p|ns_01|np_01"
	tamperedSalt := sha256.Sum256([]byte(tamperedTranscript))
	tamperedAuthKey, err := hkdf.Key(sha256.New, ikm, tamperedSalt[:], "crocmesh/1/auth-confirm", 32)
	if err != nil {
		t.Fatalf("derive tampered key: %v", err)
	}
	if bytes.Equal(authKey, tamperedAuthKey) {
		t.Fatalf("expected fingerprint tampering to invalidate authConfirmKey")
	}
}

func TestSignalingRoomLifecycleAndSecurityInvariants(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	store := NewStore(StoreConfig{
		MaxRooms:        4,
		MaxPeersPerRoom: 2,
		DefaultTTL:      5 * time.Minute,
		Now:             func() time.Time { return now },
	})

	const admission = "admission-secret-token-1234567890"
	created, err := store.CreateRoom(admission, 2, 5*time.Minute)
	if err != nil {
		t.Fatalf("CreateRoom: %v", err)
	}

	// Wrong admission token must fail.
	if _, err := store.JoinRoom(created.RoomID, "wrong-admission-token-0000", "Eve"); err != ErrAuthFailed {
		t.Fatalf("expected ErrAuthFailed, got %v", err)
	}

	// Valid join enters pending state.
	peer1, err := store.JoinRoom(created.RoomID, admission, "Peer 1")
	if err != nil {
		t.Fatalf("JoinRoom peer1: %v", err)
	}
	if peer1.Status != PeerPending {
		t.Fatalf("expected pending, got %s", peer1.Status)
	}

	// Unapproved peer cannot relay signals.
	err = store.RelaySignal(created.RoomID, peer1.Token, Envelope{
		Version: 1,
		Type:    SignalOffer,
		To:      created.SenderID,
		Epoch:   1,
		Seq:     1,
		Payload: json.RawMessage(`{"sdp":"v=0"}`),
	})
	if err != ErrPeerNotApproved {
		t.Fatalf("expected ErrPeerNotApproved, got %v", err)
	}

	// Sender approves peer1.
	status, err := store.SetPeerDecision(created.RoomID, created.Token, peer1.PeerID, true)
	if err != nil || status != PeerApproved {
		t.Fatalf("approve peer1: status=%s err=%v", status, err)
	}

	// Peer1 sends signal with spoofed From -> server MUST stamp authoritative Peer1 ID.
	err = store.RelaySignal(created.RoomID, peer1.Token, Envelope{
		Version: 1,
		Type:    SignalOffer,
		From:    "spoofed_attacker",
		To:      created.SenderID,
		Epoch:   1,
		Seq:     1,
		Payload: json.RawMessage(`{"sdp":"v=0"}`),
	})
	if err != nil {
		t.Fatalf("RelaySignal: %v", err)
	}

	// Replaying seq=1 must be rejected.
	err = store.RelaySignal(created.RoomID, peer1.Token, Envelope{
		Version: 1,
		Type:    SignalOffer,
		To:      created.SenderID,
		Epoch:   1,
		Seq:     1,
		Payload: json.RawMessage(`{"sdp":"replay"}`),
	})
	if err != ErrReplayOrStaleSeq {
		t.Fatalf("expected ErrReplayOrStaleSeq, got %v", err)
	}

	// Sender polls and receives stamped envelope.
	inbox, err := store.PollSignals(created.RoomID, created.Token)
	if err != nil || len(inbox) != 1 {
		t.Fatalf("PollSignals: len=%d err=%v", len(inbox), err)
	}
	if inbox[0].From != peer1.PeerID {
		t.Fatalf("expected authoritative From=%s, got %s", peer1.PeerID, inbox[0].From)
	}

	// Fill room cap (maxPeers=2) and verify 3rd peer gets ROOM_FULL.
	if _, err := store.JoinRoom(created.RoomID, admission, "Peer 2"); err != nil {
		t.Fatalf("JoinRoom peer2: %v", err)
	}
	if _, err := store.JoinRoom(created.RoomID, admission, "Peer 3"); err != ErrRoomFull {
		t.Fatalf("expected ErrRoomFull, got %v", err)
	}

	// Advance clock past TTL -> room expires.
	now = now.Add(6 * time.Minute)
	if _, err := store.PollSignals(created.RoomID, created.Token); err != ErrRoomExpired {
		t.Fatalf("expected ErrRoomExpired, got %v", err)
	}
}

func TestSignalingHTTPEnforcesOriginAllowlistAndPayloadCap(t *testing.T) {
	store := NewStore(StoreConfig{})
	handler := NewHandler(store, []string{"https://crocmesh.example"})
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	// Disallowed Origin must be rejected with 403.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/signaling/rooms", strings.NewReader(`{"admissionToken":"1234567890abcdef"}`))
	req.Header.Set("Origin", "https://evil.example")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed origin, got %d", rec.Code)
	}

	// Allowed Origin succeeds.
	reqOK := httptest.NewRequest(http.MethodPost, "/api/v1/signaling/rooms", strings.NewReader(`{"admissionToken":"1234567890abcdef"}`))
	reqOK.Header.Set("Origin", "https://crocmesh.example")
	recOK := httptest.NewRecorder()
	mux.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusCreated {
		t.Fatalf("expected 201 for allowed origin, got %d", recOK.Code)
	}

	// Oversized request (> MaxRequestBodyBytes) must be rejected with 413.
	hugeBody := `{"admissionToken":"` + strings.Repeat("a", MaxRequestBodyBytes+100) + `"}`
	reqBig := httptest.NewRequest(http.MethodPost, "/api/v1/signaling/rooms", strings.NewReader(hugeBody))
	reqBig.Header.Set("Origin", "https://crocmesh.example")
	recBig := httptest.NewRecorder()
	mux.ServeHTTP(recBig, reqBig)
	if recBig.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized body, got %d", recBig.Code)
	}
}
