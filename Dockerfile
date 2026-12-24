# syntax=docker/dockerfile:1
# Debian-based hardened images. Alpine (musl) is deliberately not used:
# Foundry v13 segfaulted when launching a world on it.

FROM dhi.io/node:24-debian13-dev AS dependencies
WORKDIR /launcher
RUN npm init -y && npm install --omit=dev extract-zip@2.0.1
RUN mkdir -p /out/opt/foundryvtt/versions /out/data/foundryvtt
RUN cp "$(readlink -f "$(command -v node)")" /node

# One runtime per supported Node major.
FROM dhi.io/node:20-debian13-dev AS node20
RUN cp "$(readlink -f "$(command -v node)")" /node

FROM dhi.io/node:22-debian13-dev AS node22
RUN cp "$(readlink -f "$(command -v node)")" /node

FROM dhi.io/node:24-debian13 AS runtime
WORKDIR /opt/launcher
COPY --from=dependencies /launcher/node_modules ./node_modules
COPY --from=node20 /node /opt/node/20/bin/node
COPY --from=node22 /node /opt/node/22/bin/node
COPY --from=dependencies /node /opt/node/24/bin/node
COPY --from=dependencies --chown=1000:1000 /out/ /
COPY run-server.js ./run-server.js

USER 1000:1000
ENTRYPOINT ["node", "/opt/launcher/run-server.js"]
