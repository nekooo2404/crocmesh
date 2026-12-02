package signaling

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const MaxRequestBodyBytes = MaxSignalPayloadBytes + 4096

type Handler struct {
	store          *Store
	allowedOrigins map[string]struct{}
}

func NewHandler(store *Store, allowedOrigins []string) *Handler {
	allow := make(map[string]struct{}, len(allowedOrigins))
	for _, origin := range allowedOrigins {
		trimmed := strings.TrimSpace(origin)
		if trimmed != "" {
			allow[trimmed] = struct{}{}
		}
	}
	return &Handler{
		store:          store,
		allowedOrigins: allow,
	}
}

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/signaling/rooms", h.guard(h.handleCreateRoom))
	mux.Handle("POST /api/v1/signaling/rooms/{roomId}/join", h.guard(h.handleJoinRoom))
	mux.Handle("GET /api/v1/signaling/rooms/{roomId}/peers", h.guard(h.handleListPeers))
	mux.Handle("POST /api/v1/signaling/rooms/{roomId}/approve", h.guard(h.handleApprovePeer))
	mux.Handle("POST /api/v1/signaling/rooms/{roomId}/reject", h.guard(h.handleRejectPeer))
	mux.Handle("POST /api/v1/signaling/rooms/{roomId}/signal", h.guard(h.handleRelaySignal))
	mux.Handle("GET /api/v1/signaling/rooms/{roomId}/signals", h.guard(h.handlePollSignals))
	mux.Handle("POST /api/v1/signaling/rooms/{roomId}/leave", h.guard(h.handleLeaveRoom))
}

func (h *Handler) guard(next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			if !h.isOriginAllowed(origin, r.Host) {
				writeError(w, http.StatusForbidden, "ORIGIN_FORBIDDEN")
				return
			}
		}
		r.Body = http.MaxBytesReader(w, r.Body, MaxRequestBodyBytes)
		next(w, r)
	})
}

func (h *Handler) isOriginAllowed(origin, requestHost string) bool {
	if _, ok := h.allowedOrigins[origin]; ok {
		return true
	}
	// When no explicit cross-origin allowlist is configured, allow exact same-origin requests.
	if len(h.allowedOrigins) == 0 && requestHost != "" {
		if parsed, err := url.Parse(origin); err == nil && strings.EqualFold(parsed.Host, requestHost) {
			return true
		}
	}
	return false
}

func extractBearer(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if !strings.HasPrefix(auth, prefix) {
		return ""
	}
	return strings.TrimSpace(auth[len(prefix):])
}

func (h *Handler) handleCreateRoom(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AdmissionToken string `json:"admissionToken"`
		MaxPeers       int    `json:"maxPeers"`
		TTLSeconds     int    `json:"ttlSeconds"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}

	res, err := h.store.CreateRoom(req.AdmissionToken, req.MaxPeers, time.Duration(req.TTLSeconds)*time.Second)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (h *Handler) handleJoinRoom(w http.ResponseWriter, r *http.Request) {
	roomID := r.PathValue("roomId")
	var req struct {
		AdmissionToken string `json:"admissionToken"`
		Label          string `json:"label"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}

	res, err := h.store.JoinRoom(roomID, req.AdmissionToken, req.Label)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *Handler) handleListPeers(w http.ResponseWriter, r *http.Request) {
	roomID := r.PathValue("roomId")
	token := extractBearer(r)
	peers, err := h.store.ListPeers(roomID, token)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"peers": peers})
}

func (h *Handler) handleApprovePeer(w http.ResponseWriter, r *http.Request) {
	h.handlePeerDecision(w, r, true)
}

func (h *Handler) handleRejectPeer(w http.ResponseWriter, r *http.Request) {
	h.handlePeerDecision(w, r, false)
}

func (h *Handler) handlePeerDecision(w http.ResponseWriter, r *http.Request, approve bool) {
	roomID := r.PathValue("roomId")
	token := extractBearer(r)
	var req struct {
		PeerID string `json:"peerId"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeDecodeError(w, err)
		return
	}

	status, err := h.store.SetPeerDecision(roomID, token, req.PeerID, approve)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"peerId": req.PeerID, "status": status})
}

func (h *Handler) handleRelaySignal(w http.ResponseWriter, r *http.Request) {
	roomID := r.PathValue("roomId")
	token := extractBearer(r)

	var env Envelope
	if err := decodeJSON(r, &env); err != nil {
		writeDecodeError(w, err)
		return
	}

	if err := h.store.RelaySignal(roomID, token, env); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"status": "queued"})
}

func (h *Handler) handlePollSignals(w http.ResponseWriter, r *http.Request) {
	roomID := r.PathValue("roomId")
	token := extractBearer(r)

	signals, err := h.store.PollSignals(roomID, token)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if signals == nil {
		signals = []Envelope{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"signals": signals})
}

func (h *Handler) handleLeaveRoom(w http.ResponseWriter, r *http.Request) {
	roomID := r.PathValue("roomId")
	token := extractBearer(r)

	if err := h.store.LeaveRoom(roomID, token); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "left"})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func writeDecodeError(w http.ResponseWriter, err error) {
	var maxBytesErr *http.MaxBytesError
	if errors.As(err, &maxBytesErr) {
		writeError(w, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE")
		return
	}
	writeError(w, http.StatusBadRequest, "INVALID_MESSAGE")
}

func writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrAuthFailed):
		writeError(w, http.StatusUnauthorized, "AUTH_FAILED")
	case errors.Is(err, ErrPeerNotApproved):
		writeError(w, http.StatusForbidden, "PEER_NOT_APPROVED")
	case errors.Is(err, ErrRoomNotFound), errors.Is(err, ErrPeerNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrRoomExpired):
		writeError(w, http.StatusGone, "INVITE_EXPIRED")
	case errors.Is(err, ErrRoomFull), errors.Is(err, ErrMaxRoomsReached), errors.Is(err, ErrInboxFull):
		writeError(w, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, ErrReplayOrStaleSeq):
		writeError(w, http.StatusConflict, "STALE_SEQUENCE")
	default:
		writeError(w, http.StatusBadRequest, "INVALID_MESSAGE")
	}
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
