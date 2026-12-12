FROM python:3.14-slim
WORKDIR /app
ARG DEPLOYMENT_COMMIT=local
ENV DEPLOYMENT_COMMIT=$DEPLOYMENT_COMMIT
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend backend
COPY .build/index.sqlite .build/evaluation.json .build/
USER 65534:65534
CMD ["sh", "-c", "exec uvicorn backend.api:app --host 0.0.0.0 --port $\{PORT:-8000\} --workers 1"]
