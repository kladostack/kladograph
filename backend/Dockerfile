# Backend image: the API and the collector. Pick one with the command:
#   docker run IMAGE api        # FastAPI on :8000
#   docker run IMAGE collector  # collects every SCAN_INTERVAL_SECONDS (0: manual)
FROM ghcr.io/astral-sh/uv:0.11.15 AS uv

FROM docker.io/library/python:3.12-slim AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/opt/venv UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY api ./api
COPY collector ./collector
COPY common ./common

FROM docker.io/library/python:3.12-slim AS runtime
# Security fixes newer than the base image.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
RUN useradd --uid 10001 --create-home --home-dir /home/app app \
    && mkdir -p /config /data/sso-cache /home/app/.aws \
    && chown app /config /home/app/.aws \
    # Any uid may write here: compose runs the collector as the host user
    # so it can read a mounted ~/.aws.
    && chmod 1777 /data/sso-cache /home/app /home/app/.aws
COPY --from=build /opt/venv /opt/venv
COPY --from=build /app /app
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    HOME=/home/app \
    ACCOUNTS_FILE=/config/accounts.yaml \
    AWS_SSO_CACHE_DIR=/data/sso-cache
WORKDIR /app
USER 10001
EXPOSE 8000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["api"]
