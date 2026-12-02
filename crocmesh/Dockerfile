# syntax=docker/dockerfile:1

FROM node:24-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM golang:1.27-alpine AS go-builder
WORKDIR /src
COPY go.mod ./
COPY cmd/ ./cmd/
COPY internal/ ./internal/
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/crocmesh-web ./cmd/crocmesh-web

FROM alpine:3.21
RUN addgroup -S crocmesh && adduser -S -G crocmesh crocmesh
WORKDIR /srv
COPY --from=go-builder /out/crocmesh-web /usr/local/bin/crocmesh-web
COPY --from=web-builder /src/web/dist /srv/web
USER crocmesh
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/bin/sh", "-c", "exec /usr/local/bin/crocmesh-web --bind 0.0.0.0:${PORT:-8080} --static-dir /srv/web"]
