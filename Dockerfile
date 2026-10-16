FROM node:24-alpine AS builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable

WORKDIR /app

COPY . .

RUN pnpm install --frozen-lockfile
RUN pnpm docker:build

FROM node:24-alpine AS runtime

WORKDIR /app

ENV HOST=0.0.0.0
ENV PORT=8080
ENV NODE_ENV=production

COPY --from=builder --chown=node:node /app/docker-dist/ /app/

USER node

EXPOSE 8080

ENTRYPOINT ["node"]
CMD ["/app/gateway.mjs"]
