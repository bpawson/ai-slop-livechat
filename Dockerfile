# AI Slop Livechat: one container = API + job worker + the block site (site/dist), SQLite + job files on a volume at /data.
# Railway builds this automatically (a Dockerfile at the repo root). Local try-out:
#   docker build -t slopchat . && docker run --rm -p 8000:8000 -e APP_ENV=dev -v slopdata:/data slopchat
# A production start needs APP_URL and the owner's LEGAL_* details (server/deploy/DEPLOY.md, section 2); the server says which is missing.

# ---- 1. the site: Astro builds site/ into static files (the legal faces are rendered from server/legal/*.md) ----
FROM node:24-trixie-slim AS site
ENV ASTRO_TELEMETRY_DISABLED=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false
WORKDIR /build/site
COPY site/package.json site/package-lock.json ./
RUN npm ci
COPY site/ ./
COPY server/legal/ /build/server/legal/
# the site's address for its share tags (absolute links): Railway passes the service's APP_URL variable to this
# build; empty = the product's domain in site/src/content/offer.json
ARG APP_URL=
RUN APP_URL="$APP_URL" npm run build

# ---- 2. the server: Python 3.14 (what the code is developed and tested on; it needs >= 3.12) ----
FROM python:3.14-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    APP_ENV=production \
    DATA_DIR=/data \
    WEB_DIR=/app/site/dist \
    PORT=8000

# ffmpeg + ffprobe measure every uploaded audio segment (billing) - the app refuses uploads without them.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --user-group --home-dir /app --shell /usr/sbin/nologin slopchat

WORKDIR /app
COPY server/requirements.txt server/requirements.txt
# runtime dependencies only (the test runner stays out of the image)
RUN grep -viE '^[[:space:]]*pytest' server/requirements.txt > /tmp/requirements.txt \
 && pip install -r /tmp/requirements.txt \
 && rm /tmp/requirements.txt

COPY pyproject.toml ./
COPY slopchat/ slopchat/
COPY server/ server/
# the build stops here if the Terms, Privacy or Refunds text has a [BLANK] or a {{token}} the server doesn't fill
RUN python server/scripts/check_legal.py
COPY --from=site /build/site/dist site/dist/
# code and site are read-only for the app user; only the volume is writable
RUN python -m compileall -q slopchat server/app server/scripts \
 && test -f site/dist/index.html && test -f site/dist/404.html \
 && mkdir -p /data && chown slopchat:slopchat /data

WORKDIR /app/server
EXPOSE 8000
# Railway ignores this (it uses the service's healthcheck path, /api/health); plain Docker / other hosts use it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["python", "-c", "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health/live' % os.environ.get('PORT', '8000'), timeout=4)"]
# Starts as root only to make the (root-owned) Railway volume writable, then drops to the slopchat user and
# execs uvicorn (one worker: the job queue, rate limits and kill switches live in that one process).
ENTRYPOINT ["python", "/app/server/deploy/docker-entrypoint.py"]
