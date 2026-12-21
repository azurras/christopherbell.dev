FROM eclipse-temurin:25-jdk@sha256:eb239215d8ac266fa3bee3a79b24274dcfb53ce7e762d24d2147685435b1aaec AS build
WORKDIR /src
COPY gradlew build.gradle.kts settings.gradle.kts ./
COPY gradle/ gradle/
COPY cbell-lib/build.gradle.kts cbell-lib/
COPY website/build.gradle.kts website/
COPY ops/production/linux/gradle-with-retry.sh ops/production/linux/
RUN sh ops/production/linux/gradle-with-retry.sh --no-daemon \
        -PreleaseVersion=0.0.0-dev.0000000000000000000000000000000000000000 \
        :website:dependencies --configuration compileClasspath \
    && sh ops/production/linux/gradle-with-retry.sh --no-daemon \
        -PreleaseVersion=0.0.0-dev.0000000000000000000000000000000000000000 \
        :website:dependencies --configuration runtimeClasspath
COPY cbell-lib/src/ cbell-lib/src/
COPY website/src/ website/src/
ARG SOURCE_REVISION
RUN printf '%s\n' "$SOURCE_REVISION" | grep -Eq '^[a-f0-9]{40}$' \
    && sh ops/production/linux/gradle-with-retry.sh --no-daemon \
        :website:bootJar "-PreleaseVersion=0.0.0-dev.$SOURCE_REVISION"
RUN printf '{"sha":"%s","source":"oci","builtAt":"%s","musicSchema":"TARGET","domainSchema":"TARGET"}\n' \
    "$SOURCE_REVISION" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > /src/release.json

FROM eclipse-temurin:25-jre@sha256:9d77fb5aea608a432ba5d27f56955e785b8f7f2f646672f702d1c662d4de556c AS website
ARG SOURCE_REVISION
ENV GIT_COMMIT=$SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
WORKDIR /app
COPY --from=build /src/website/build/libs/website.jar /src/release.json /app/
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/website.jar"]

FROM website AS music
USER root
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg=7:8.0.1-3ubuntu2 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0755 /opt/music-tools \
    && printf '%s\n' \
      'bdf6aabffdba7411edff8d36c389d695257fcdf823d196020176e117612862f6  /usr/bin/ffmpeg' \
      'a6dac1e9e8631e04075d06854cc4069308aec279bb04683b4a0bca5e4f54b2fe  /usr/bin/ffprobe' \
      > /opt/music-tools/verified.sha256 \
    && sha256sum --check --strict /opt/music-tools/verified.sha256 \
    && ldd /usr/bin/ffmpeg /usr/bin/ffprobe > /tmp/music-dependencies \
    && ! grep -q 'not found' /tmp/music-dependencies \
    && awk '$2 == "=>" && $3 ~ /^\// {print $3} $1 ~ /^\// && $2 ~ /^\(/ {print $1}' /tmp/music-dependencies \
        | sort -u > /tmp/music-library-paths \
    && test -s /tmp/music-library-paths \
    && xargs -r sha256sum < /tmp/music-library-paths >> /opt/music-tools/verified.sha256 \
    && rm /tmp/music-dependencies /tmp/music-library-paths
ENV APP_MUSIC_VERIFY_IMAGE_TOOLS=true
USER 10001:10001

FROM website AS default
