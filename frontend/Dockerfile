# Frontend image: the built map behind nginx, with /api proxied to the API.
FROM docker.io/library/node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM docker.io/nginxinc/nginx-unprivileged:1.30.6-alpine AS runtime
# Security fixes newer than the base image.
USER root
RUN apk upgrade --no-cache
USER 101
# The API base URL; templates are filled from the environment at start.
ENV API_UPSTREAM=http://api:8000
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
