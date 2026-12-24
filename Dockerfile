FROM node:24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY shared ./shared
COPY server ./server
COPY client ./client

ARG VITE_CLERK_PUBLISHABLE_KEY=""
ARG VITE_APPINSIGHTS_CONNECTION_STRING=""
ENV VITE_CLERK_PUBLISHABLE_KEY=${VITE_CLERK_PUBLISHABLE_KEY}
ENV VITE_APPINSIGHTS_CONNECTION_STRING=${VITE_APPINSIGHTS_CONNECTION_STRING}

RUN npm run build

FROM node:24-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY data/questions.pl.json ./data/questions.pl.json

EXPOSE 3001

CMD ["node", "dist-server/server/index.js"]
