ARG GO_BASE_IMAGE=golang:1.25-alpine
ARG ALPINE_BASE_IMAGE=alpine:3.22

FROM ${GO_BASE_IMAGE} AS worker-builder

WORKDIR /src

COPY worker/go.mod worker/go.sum ./
RUN go mod download

COPY worker/ ./
RUN set -e; for cmd in worker prompt-sync rollback-preflight image-history; do \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o "/out/narra-$cmd" "./cmd/$cmd"; \
    done

FROM ${ALPINE_BASE_IMAGE}

WORKDIR /app

COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY --from=worker-builder /out/ ./
COPY contracts/ ./contracts/

EXPOSE 8081

STOPSIGNAL SIGTERM

CMD ["/app/narra-worker"]
