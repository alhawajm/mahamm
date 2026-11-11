FROM node:24-bookworm-slim AS dependencies
WORKDIR /backup
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The tools do not use Prisma; do not run the application's generation hook.
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM postgres:16-bookworm AS runtime
WORKDIR /backup
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=dependencies /backup/node_modules ./node_modules
COPY package.json ./package.json
COPY tools/backup*.ts tools/backup*.mjs tools/restore-backup*.ts tools/restore-backup*.mjs ./tools/
COPY src/lib/clock.ts ./src/lib/clock.ts
RUN node --version && pg_dump --version && pg_restore --version
USER postgres
ENTRYPOINT []
CMD ["node", "tools/backup-cli.mjs"]
