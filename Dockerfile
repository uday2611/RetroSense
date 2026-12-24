FROM node:22-slim AS dashboard
WORKDIR /build
COPY dashboard/package.json dashboard/package-lock.json ./
RUN npm ci
COPY dashboard/ ./
RUN VITE_HOSTED=1 npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 RETROSENSE_HOSTED=1 PORT=10000 OPENBLAS_NUM_THREADS=1
WORKDIR /app
COPY requirements-hosted.txt .
RUN pip install --no-cache-dir -r requirements-hosted.txt && python -c "import cv2, numpy, fastapi"
COPY retrosense/ retrosense/
COPY --from=dashboard /build/dist hosted-dashboard/
USER 10001:10001
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/api/health',timeout=3)"
CMD ["sh","-c","exec uvicorn retrosense.hosted:app --host 0.0.0.0 --port ${PORT} --workers 1 --no-access-log --ws-max-size 1024 --ws-max-queue 2 --limit-concurrency 80"]
