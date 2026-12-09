# ---------- build ----------
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter fix-sandbox...
RUN pnpm --filter fix-sandbox build

# ---------- runtime ----------
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      git ca-certificates python3 make g++ procps \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable \
 && groupadd -g 1001 sandbox && useradd -u 1001 -g 1001 -M -s /usr/sbin/nologin sandbox \
 && find / -xdev -perm /6000 -type f -exec chmod a-s {} + 2>/dev/null || true   # strip setuid/setgid

ENV NODE_ENV=production \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /opt/sandbox
COPY --from=build --chown=root:root /repo/apps/fix-sandbox/dist/index.cjs ./index.cjs
RUN chmod 700 /opt/sandbox && chmod 400 index.cjs

ENTRYPOINT ["node", "/opt/sandbox/index.cjs"]


# FROM node:22-alpine

# RUN apk add --no-cache git curl
# RUN corepack enable

# WORKDIR /home/app

# COPY pnpm-lock.yaml .
# COPY pnpm-workspace.yaml .
# COPY package.json .
# COPY tsconfig.json .

# # COPY packages/agents ./packages/agents
# COPY apps/fix-sandbox/src ./apps/fix-sandbox/src
# COPY apps/fix-sandbox/package.json ./apps/fix-sandbox/package.json
# COPY apps/fix-sandbox/tsconfig.json ./apps/fix-sandbox/tsconfig.json

# RUN pnpm install --frozen-lockfile
# RUN pnpm --filter fix-sandbox build

# WORKDIR /home/app/apps/fix-sandbox

# ENTRYPOINT ["node", "dist/index.js"]