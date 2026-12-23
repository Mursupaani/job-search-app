FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS node-base

FROM node-base AS server-runtime-deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node-base AS server-dev-deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM node-base AS web-dev-deps
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM web-dev-deps AS web-build
COPY web/tsconfig.json web/tsconfig.app.json web/vite.config.ts web/index.html ./
COPY web/src ./src
RUN npm run typecheck:app && npm run build

FROM server-runtime-deps AS app
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY server/start-local-https.sh ./
COPY server/src/account-password.ts server/src/ai-crypto.ts server/src/ai-gateway.ts server/src/ai-limits.ts server/src/ai-redaction.ts server/src/ai-routes.ts server/src/app-server.ts server/src/assessment-schemas.ts server/src/auth-check.ts server/src/background-worker.ts server/src/career-profile.ts server/src/cv-files.ts server/src/db.ts server/src/ecb-rates.ts server/src/gemini-client.ts server/src/http-request.ts server/src/http-response.ts server/src/http-server.ts server/src/job-postings.ts server/src/jobs-routes.ts server/src/local-session.ts server/src/matching-scoring.ts server/src/matching.ts server/src/pdf-extract.ts server/src/posting-assessments.ts server/src/posting-url-import.ts server/src/safe-url-fetch.ts server/src/web-assets.ts ./src/
COPY --from=web-build /web/dist ./web-dist/
USER node
CMD ["sh", "./start-local-https.sh", "src/app-server.ts"]

FROM server-runtime-deps AS document-sandbox
COPY server/src/document-sandbox-server.ts server/src/http-response.ts server/src/http-server.ts server/src/pdf-extract.ts server/src/pdf-extract-worker.ts ./src/
USER node
CMD ["node", "--max-old-space-size=384", "src/document-sandbox-server.ts"]

FROM server-runtime-deps AS app-tests
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY server/src/account-password.ts server/src/ai-crypto.ts server/src/ai-gateway.ts server/src/ai-limits.ts server/src/ai-redaction.ts server/src/ai-routes.ts server/src/assessment-schemas.ts server/src/auth-check.ts server/src/background-worker.ts server/src/career-profile.ts server/src/cv-files.ts server/src/db.ts server/src/document-sandbox-server.ts server/src/ecb-rates.ts server/src/gemini-client.ts server/src/http-request.ts server/src/http-response.ts server/src/http-server.ts server/src/job-postings.ts server/src/jobs-routes.ts server/src/local-session.ts server/src/matching-scoring.ts server/src/matching.ts server/src/pdf-extract.ts server/src/pdf-extract-worker.ts server/src/posting-assessments.ts server/src/posting-url-import.ts server/src/safe-url-fetch.ts ./src/
COPY server/tests/ai-api.test.ts server/tests/ai-crypto.test.ts server/tests/ai-gateway.test.ts server/tests/ai-limits.test.ts server/tests/ai-redaction.test.ts server/tests/app-server.test.ts server/tests/background-worker.test.ts server/tests/career-profile.test.ts server/tests/cv-files.test.ts server/tests/db.test.ts server/tests/document-sandbox.test.ts server/tests/ecb-rates.test.ts server/tests/fictional-account.ts server/tests/gemini-client.test.ts server/tests/http-response.test.ts server/tests/http-server.test.ts server/tests/job-postings.test.ts server/tests/matching-scoring.test.ts server/tests/matching.test.ts server/tests/pdf-extract.test.ts server/tests/pdf-fixtures.ts server/tests/posting-assessments.test.ts server/tests/posting-url-import.test.ts server/tests/safe-url-fetch.test.ts server/tests/web-app.test.ts ./tests/
USER node

FROM server-runtime-deps AS password-tests
COPY server/src/account-password.ts server/src/db.ts ./src/
COPY server/tests/account-password.test.ts ./tests/
USER node
CMD ["node", "--test", "tests/account-password.test.ts"]

FROM server-dev-deps AS server-typecheck
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/tests ./tests
USER node
CMD ["npm", "run", "typecheck"]

FROM web-dev-deps AS web-typecheck
COPY web/tsconfig.json web/tsconfig.app.json web/vite.config.ts ./
COPY web/src ./src
COPY web/tests ./tests
USER node
CMD ["npm", "run", "typecheck"]
