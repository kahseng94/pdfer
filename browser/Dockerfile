FROM ghcr.io/astral-sh/uv:0.11.28@sha256:0f36cb9361a3346885ca3677e3767016687b5a170c1a6b88465ec14aefec90aa AS uv
FROM python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS numpy-wheel
RUN apt-get update && apt-get install -y --no-install-recommends build-essential gfortran pkg-config libblas-dev liblapack-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY backend/uv.lock ./uv.lock
COPY browser/numpy-wheel.py ./numpy-wheel.py
RUN python numpy-wheel.py

FROM python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy IMAGEIO_FFMPEG_EXE=/usr/bin/ffmpeg PDFER_DATA_DIR=/tmp/pdfer-data HOME=/tmp
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress tesseract-ocr tesseract-ocr-eng tesseract-ocr-osd fonts-liberation fonts-dejavu-core ffmpeg libblas3 liblapack3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
COPY --from=numpy-wheel /wheels /tmp/pdfer-numeric-wheels
RUN uv sync --frozen --no-dev --no-install-project --no-cache && \
    uv pip install --python /app/.venv/bin/python --no-deps --reinstall /tmp/pdfer-numeric-wheels/*.whl && rm -rf /tmp/pdfer-numeric-wheels && \
    find /app/.venv -path '*/imageio_ffmpeg/binaries/ffmpeg-linux-*' -type f -delete && \
    python -m compileall -q -j 2 /usr/local/lib/python3.14
COPY backend/src ./src
COPY browser/guest.py ./guest.py
COPY --chmod=0755 browser/pdfer-init /sbin/pdfer-init
RUN ln -sfn pdfer-init /sbin/init && /app/.venv/bin/python -m compileall -q -j 2 /app/src /app/guest.py
ENV PYTHONPATH=/app/src PATH=/app/.venv/bin:$PATH
ENTRYPOINT ["/app/.venv/bin/python", "-u", "/app/guest.py"]
