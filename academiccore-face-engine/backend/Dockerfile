# AcademicCore Face Engine FastAPI Backend (Render / Cloud Run Docker Container)
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/backend

# System libraries required by OpenCV (cv2) and ONNX Runtime on slim Debian
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgl1 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies first for better Docker layer caching
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --upgrade pip && pip install --no-cache-dir -r /app/backend/requirements.txt

# Copy backend source code and verified ONNX model files
COPY backend/app /app/backend/app
COPY face-engine/models/*.onnx /app/face-engine/models/

# Create writable runtime vault storage directory with non-root ownership
RUN groupadd --system appuser && useradd --system --gid appuser --home /app appuser \
    && mkdir -p /app/storage/biometric_vault \
    && chown -R appuser:appuser /app

USER appuser
WORKDIR /app/backend

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
