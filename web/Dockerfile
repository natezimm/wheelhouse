# Build from the repository root: docker build -f web/Dockerfile .
FROM node:26-alpine AS build
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build
# Compressed once here, at the best ratio, so nginx sends these files as they are (gzip_static).
RUN find dist/web/browser -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.html' -o -name '*.webmanifest' \) -size +1k -exec gzip -9 -k -n {} +

FROM nginx:1.31-alpine
# Take Alpine's fixes released since the base image was built, so the image scan finds no fixable advisories.
# CI passes today's date as APK_REFRESH, so a layer cached on an earlier day is not reused and misses new fixes.
ARG APK_REFRESH
RUN echo "Alpine fixes as of ${APK_REFRESH:-now}" && apk upgrade --no-cache
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist/web/browser /usr/share/nginx/html
