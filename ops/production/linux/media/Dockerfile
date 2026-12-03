FROM ubuntu@sha256:261d8cb462e9e7dba34577fd5e443220b1d9cc650157958bbab4523a5c5124e2

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg=7:6.1.1-3ubuntu5 python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/cbell-media
COPY media_protocol.py media_sandbox.py media_worker.py ./
RUN ldd /usr/bin/ffmpeg /usr/bin/ffprobe > /tmp/media-dependencies \
    && awk '$2 == "=>" && $3 ~ /^\// {print $3} $1 ~ /^\// && $2 ~ /^\(/ {print $1}' /tmp/media-dependencies \
        | sort -u > /tmp/media-library-paths \
    && test -s /tmp/media-library-paths \
    && xargs -r sha256sum < /tmp/media-library-paths > media-libraries.sha256 \
    && dpkg-query -W > media-packages.txt \
    && rm /tmp/media-dependencies /tmp/media-library-paths
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 10002:10001
ENTRYPOINT ["/usr/bin/python3", "/opt/cbell-media/media_worker.py"]
