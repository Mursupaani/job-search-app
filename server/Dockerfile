FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS node-base

FROM node-base AS server-runtime-deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node-base AS server-dev-deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM server-runtime-deps AS local-https
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY server/start-local-https.sh ./
COPY server/src/http-server.ts ./src/
USER node
CMD ["sh", "./start-local-https.sh"]

FROM node-base AS web-build
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/tsconfig.json web/vite.config.ts web/index.html ./
COPY web/src ./src
RUN npm run typecheck && npm run build

FROM local-https AS app
COPY server/src/account-password.ts server/src/app-server.ts server/src/auth-check.ts server/src/job-postings.ts server/src/local-session.ts server/src/web-assets.ts ./src/
COPY --from=web-build /web/dist ./web-dist/
CMD ["sh", "./start-local-https.sh", "src/app-server.ts"]

FROM app AS local-exercise
COPY server/src/local-auth-server.ts server/src/auth-check-form.html server/src/auth-check-form.js ./src/
COPY server/tests/fictional-account.ts ./exercise/fictional-account.ts
CMD ["sh", "./start-local-https.sh", "src/local-auth-server.ts"]

FROM server-runtime-deps AS app-tests
COPY server/src/account-password.ts ./src/
COPY server/tests/app-server.test.ts server/tests/fictional-account.ts server/tests/job-postings.test.ts server/tests/web-app.test.ts ./tests/
USER node

FROM local-exercise AS auth-check-tests
COPY server/tests/auth-check.test.ts server/tests/fictional-account.ts server/tests/job-postings.test.ts server/tests/web-app.test.ts ./tests/
CMD ["sh", "./start-local-https.sh", "src/local-auth-server.ts"]

FROM server-runtime-deps AS password-tests
COPY server/src/account-password.ts ./src/
COPY server/tests/account-password.test.ts ./tests/
USER node
CMD ["node", "--test", "tests/account-password.test.ts"]

FROM server-dev-deps AS server-typecheck
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/tests ./tests
USER node
CMD ["npm", "run", "typecheck"]
