# MedCodeAI Next.js workspace image. Used by docker-compose.yml.
FROM node:24-alpine

WORKDIR /app

# The browser calls the Nginx load balancer by default in the Compose setup.
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:8088/api/v1
ARG MEDCODE_API_ORIGIN
ARG RENDER
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN if [ "${RENDER:-}" = true ] || [ -n "${MEDCODE_API_ORIGIN:-}" ]; then \
      node -e "const url = new URL(process.env.MEDCODE_API_ORIGIN); if (url.protocol !== 'https:' || url.origin !== process.env.MEDCODE_API_ORIGIN) throw new Error('Set MEDCODE_API_ORIGIN to the Render backend HTTPS origin');" \
      && NEXT_PUBLIC_API_BASE_URL="${MEDCODE_API_ORIGIN}/api/v1" npm run build; \
    else npm run build; fi

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
