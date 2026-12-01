FROM node:22-alpine

RUN apk add --no-cache git curl

WORKDIR /home/app

COPY pnpm-lock.yaml .

COPY package.json .
COPY tsconfig.json .

# COPY packages/agents ./packages/agents
COPY apps/fix-sandbox/src ./apps/fix-sandbox/src

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @repo/agents build
RUN pnpm --filter fix-sandbox build

WORKDIR /home/app/apps/fix-sandbox

ENTRYPOINT ["node", "dist/index.js"]