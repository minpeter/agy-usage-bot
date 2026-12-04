FROM oven/bun:1-alpine AS web-build
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bun run build

FROM python:3.13-slim
WORKDIR /app
RUN groupadd -r agybot && useradd -r -g agybot -d /var/lib/agy-usage-bot agybot \
    && mkdir -p /var/lib/agy-usage-bot /etc/agy-usage-bot \
    && chown -R agybot:agybot /var/lib/agy-usage-bot
COPY bot.py web.py agy-accounts.py ./
COPY --from=web-build /src/web/dist ./web-dist
USER agybot
ENV WEB_HOST=0.0.0.0 WEB_PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8787/healthz', timeout=3)" || exit 1
CMD ["python3", "/app/web.py", "--host", "0.0.0.0", "--port", "8787"]
