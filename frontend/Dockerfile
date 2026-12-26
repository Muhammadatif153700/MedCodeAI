# MedCodeAI Next.js workspace image. Used by docker-compose.yml.
FROM node:24-alpine

WORKDIR /app

# The browser calls the Nginx load balancer by default in the Compose setup.
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:8088/api/v1
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
