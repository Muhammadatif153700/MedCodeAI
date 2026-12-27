# MedCodeAI API image. Used by docker-compose.yml for backend-1 and backend-2.
ARG BACKEND_IMAGE=api
FROM node:24-alpine AS api

WORKDIR /app
RUN apk add --no-cache openssl

# Install dependencies (including the Prisma CLI needed to generate the client)
# from the lockfile so every instance runs identical code.
COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate
RUN npm prune --omit=dev

COPY src ./src
COPY docs ./docs

# Shared upload directory for load-balanced instances (see docker-compose.yml).
RUN mkdir -p /data/medical-records
ENV MEDICAL_UPLOAD_DIR=/data/medical-records
ENV NODE_ENV=production

EXPOSE 5000

# Exec form keeps Node as PID 1 so SIGTERM triggers the graceful shutdown in
# src/server.js (closes HTTP server, Redis connection and Prisma client).
CMD ["node", "src/server.js"]

FROM api AS render
RUN apk add --no-cache nginx
COPY render ./render
EXPOSE 10000
CMD ["node", "render/start.js"]

# Compose defaults to the existing single-API image; Render selects its own target.
FROM ${BACKEND_IMAGE} AS final
