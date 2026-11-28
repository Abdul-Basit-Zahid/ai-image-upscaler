# Debian-based Node.js image: ONNX Runtime ships CPU binaries for glibc Linux,
# which Apify's Alpine images don't provide.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    # Only the bundled CPU runtime is needed; skip optional GPU downloads.
    ONNXRUNTIME_NODE_INSTALL=skip

WORKDIR /usr/src/app

COPY --chown=node:node package*.json ./
# Optional dependencies must stay: sharp loads its Linux binary from one.
RUN npm install --omit=dev \
    && npm cache clean --force \
    && node -e "require('sharp'); require('onnxruntime-node'); console.log('sharp and onnxruntime-node load OK')"

COPY --chown=node:node . ./

USER node
CMD ["npm", "start", "--silent"]
