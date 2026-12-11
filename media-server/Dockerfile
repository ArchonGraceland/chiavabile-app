FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY server.mjs ./

ENV PORT=8787 MEDIA_DIR=/data
VOLUME /data
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/ >/dev/null || exit 1
CMD ["node", "server.mjs"]
