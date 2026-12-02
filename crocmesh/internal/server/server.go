package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nekooo2404/crocmesh/crocmesh/internal/signaling"
	"github.com/nekooo2404/crocmesh/crocmesh/internal/turn"
)

const (
	Version  = "0.1.0-m0"
	Protocol = "crocmesh/1-draft"
)

type HealthResponse struct {
	Status   string `json:"status"`
	Version  string `json:"version"`
	Protocol string `json:"protocol"`
}

type Config struct {
	BindAddr       string
	StaticDir      string
	AllowedOrigins []string
}

func NewHandler(staticDir string, allowedOrigins ...string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", handleHealth)

	sigStore := signaling.NewStore(signaling.StoreConfig{})
	sigHandler := signaling.NewHandler(sigStore, allowedOrigins)
	sigHandler.RegisterRoutes(mux)
	mux.HandleFunc("GET /api/v1/ice-config", handleICEConfig)

	if staticDir != "" {
		absDir, err := filepath.Abs(staticDir)
		if err == nil {
			if info, statErr := os.Stat(absDir); statErr == nil && info.IsDir() {
				fs := http.FileServer(http.Dir(absDir))
				mux.Handle("/", fs)
			}
		}
	}

	return withSecurityHeaders(mux)
}

func NewHTTPServer(cfg Config) *http.Server {
	addr := cfg.BindAddr
	if addr == "" {
		addr = "127.0.0.1:8080"
	}

	return &http.Server{
		Addr:              addr,
		Handler:           NewHandler(cfg.StaticDir, cfg.AllowedOrigins...),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(HealthResponse{
		Status:   "ok",
		Version:  Version,
		Protocol: Protocol,
	})
}

func handleICEConfig(w http.ResponseWriter, _ *http.Request) {
	servers := []map[string]any{
		{"urls": []string{"stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"}},
	}

	turnSecret := strings.TrimSpace(os.Getenv("TURN_SHARED_SECRET"))
	turnURLsRaw := strings.TrimSpace(os.Getenv("TURN_URLS"))
	if turnSecret != "" && turnURLsRaw != "" {
		urls := strings.Split(turnURLsRaw, ",")
		if issuer, err := turn.NewIssuer(turn.Config{SharedSecret: turnSecret, RelayURLs: urls}); err == nil {
			if bundle, issueErr := issuer.Issue("crocmesh-peer", false); issueErr == nil {
				for _, s := range bundle.ICEServers {
					servers = append(servers, map[string]any{
						"urls":       s.URLs,
						"username":   s.Username,
						"credential": s.Credential,
					})
				}
			}
		}
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"iceServers": servers})
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' ws: wss:; base-uri 'none'; frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}
