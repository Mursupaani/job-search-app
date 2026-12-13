FROM node:26.13.1-bookworm-slim@sha256:5df79989ed685e09f0a98019db4cebfb22fb9df1a53c0161664a011f7ff6b0f1 AS server-base

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY src/ ./src/

FROM server-base AS local-https
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY start-local-https.sh ./
USER node
CMD ["sh", "./start-local-https.sh"]

FROM local-https AS auth-check-tests
COPY tests/auth-check.test.ts tests/fictional-account.ts ./tests/

FROM server-base AS password-tests
COPY tests/ ./tests/
CMD ["node", "--test", "tests/account-password.test.ts"]
