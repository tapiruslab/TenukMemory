# Downloads the official verified TapisaurusDB release binary for Linux (x86_64 or arm64)
FROM debian:bookworm-slim

ARG TAPISAURUS_VERSION=v0.5.1
ARG TARGETARCH=amd64

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl tar \
    && rm -rf /var/lib/apt/lists/*

RUN if [ "$TARGETARCH" = "arm64" ]; then \
      ASSET="tapisaurus-linux-arm64-robot-chip.tar.gz"; \
    else \
      ASSET="tapisaurus-linux-x86_64.tar.gz"; \
    fi \
    && curl -fsSL "https://github.com/tapiruslab/TapisaurusDB/releases/download/${TAPISAURUS_VERSION}/${ASSET}" -o /tmp/tapisaurus.tar.gz \
    && tar -xzf /tmp/tapisaurus.tar.gz -C /usr/local/bin \
    && chmod +x /usr/local/bin/tapisaurus \
    && rm -f /tmp/tapisaurus.tar.gz

WORKDIR /data
VOLUME ["/data"]

EXPOSE 27018 5433 3306 27017 6379 50051

ENTRYPOINT ["/usr/local/bin/tapisaurus"]
CMD ["serve", "--pg-port", "5433"]
