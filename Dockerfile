FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js feud-engine.js feud-default.js booth-server.js store.js mail.js galleries.js ./
COPY booth-pc ./booth-pc
COPY public ./public
RUN mkdir -p /data/photos
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
