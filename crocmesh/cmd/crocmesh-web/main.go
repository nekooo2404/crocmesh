package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/nekooo2404/crocmesh/crocmesh/internal/server"
)

func main() {
	defaultBind := "127.0.0.1:8080"
	if port := strings.TrimSpace(os.Getenv("PORT")); port != "" {
		defaultBind = "0.0.0.0:" + port
	}
	bindAddr := flag.String("bind", defaultBind, "HTTP listen address")
	staticDir := flag.String("static-dir", "", "Optional directory serving built web assets")
	flag.Parse()

	var allowedOrigins []string
	if raw := strings.TrimSpace(os.Getenv("CROCMESH_ALLOWED_ORIGINS")); raw != "" {
		allowedOrigins = strings.Split(raw, ",")
	}

	srv := server.NewHTTPServer(server.Config{
		BindAddr:       *bindAddr,
		StaticDir:      *staticDir,
		AllowedOrigins: allowedOrigins,
	})

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		log.Printf("crocmesh-web listening on %s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("graceful shutdown error: %v", err)
		}
	case err := <-errCh:
		if err != nil {
			log.Fatalf("server error: %v", err)
		}
	}
}
