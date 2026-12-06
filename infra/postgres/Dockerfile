# Postgres 18 with WAL-G: continuous WAL archiving and daily base backups to an
# S3-compatible bucket, for point-in-time recovery (docs/runbook.md).
# Build: docker build -t erp-saas/postgres infra/postgres
FROM postgres:18-bookworm

ARG WALG_VERSION=v3.0.10
ARG WALG_SHA256_AMD64=5dac31ca337fda10a0e22cf722ee751cd64d4b972fb99fe3cedac1f73f5a2fa4
ARG WALG_SHA256_ARM64=d1b720fc1f6f716939fbf29c32b755994dd96a9b374de03cdab607d036bfaea7
ARG TARGETARCH

# Built for Ubuntu 22.04 (glibc 2.35); bookworm has glibc 2.36.
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) arch=amd64; sum="$WALG_SHA256_AMD64" ;; \
      arm64) arch=aarch64; sum="$WALG_SHA256_ARM64" ;; \
      *) echo "unsupported arch ${TARGETARCH}"; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL --retry 5 --retry-all-errors -o /tmp/walg.tgz \
      "https://github.com/wal-g/wal-g/releases/download/${WALG_VERSION}/wal-g-pg-22.04-${arch}.tar.gz"; \
    echo "${sum}  /tmp/walg.tgz" | sha256sum -c -; \
    tar -xzf /tmp/walg.tgz -C /tmp; \
    install -m 0755 "/tmp/wal-g-pg-22.04-${arch}" /usr/local/bin/wal-g; \
    rm -f /tmp/walg.tgz /tmp/wal-g-pg-*; \
    wal-g --version

COPY scripts/ /usr/local/bin/
COPY init/ /docker-entrypoint-initdb.d/
