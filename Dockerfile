# syntax=docker/dockerfile:1
# Một ảnh dùng chung cho API (NestJS) và web (Next.js); docker-compose.yml chọn lệnh chạy cho từng dịch vụ.
FROM node:24-trixie-slim

# openssl: Prisma migrate; postgresql-client 17: pg_dump cho sao lưu, cùng phiên bản với dịch vụ postgres.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.14.0 \
  && mkdir -p /app /data \
  && chown node:node /app /data

USER node
WORKDIR /app
COPY --chown=node:node . .

RUN --mount=type=cache,id=pvh-pnpm-store,target=/home/node/pnpm-store,uid=1000,gid=1000 \
  pnpm install --frozen-lockfile --store-dir /home/node/pnpm-store

# Trình duyệt chỉ gọi web; web chuyển tiếp /api sang API. Các giá trị này được ghi cứng lúc build.
ARG WEB_PORT=3000
ENV NEXT_PUBLIC_API_URL=/api \
  API_INTERNAL_URL=http://api:4000/api \
  NEXT_PUBLIC_SITE_URL=http://localhost:${WEB_PORT} \
  NEXT_TELEMETRY_DISABLED=1
RUN pnpm build
