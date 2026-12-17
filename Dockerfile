FROM node:22-bookworm-slim

ENV NODE_ENV=production FFMPEG_BIN=/usr/bin/ffmpeg \
    MCP_CACHE_DIR=/var/cache/mcp-video-analyzer

WORKDIR /srv/mcp

RUN apt-get -o Acquire::ForceIPv4=true update \
    && apt-get -o Acquire::ForceIPv4=true install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Avoid the optional bundled-binary download, which can hang in some regions.
# The package uses Debian's maintained FFmpeg binary instead.
RUN npm install --global --omit=dev --ignore-scripts supergateway@4.2.0 mcp-video-analyzer@0.11.0 \
    && mkdir -p /var/cache/mcp-video-analyzer \
    && chown -R node:node /var/cache/mcp-video-analyzer

USER node
EXPOSE 8080

ENTRYPOINT ["supergateway", "--stdio", "mcp-video-analyzer", "--outputTransport", "streamableHttp", "--port", "8080", "--host", "0.0.0.0", "--streamableHttpPath", "/mcp", "--healthEndpoint", "/healthz", "--healthCheck", "server"]
