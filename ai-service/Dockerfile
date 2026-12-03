FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    APP_ENV=production \
    EMBEDDING_PROVIDER=onnx \
    ONNX_EMBEDDING_MODEL=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2 \
    FASTEMBED_CACHE_PATH=/app/.cache/fastembed

WORKDIR /app

# Create non-root runtime user
RUN groupadd -r appuser && useradd -r -g appuser -m -d /app appuser

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY models ./models

# Pre-warm ONNX multilingual embedding model into image cache (zero PyTorch)
RUN mkdir -p /app/.cache/fastembed && \
    python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2')" && \
    chown -R appuser:appuser /app

# Optional build arg to pull prompt_guard_head.onnx directly from Hugging Face Hub
ARG GUARD_HF_REPO=""
RUN if [ -n "$GUARD_HF_REPO" ]; then \
      python -c "from huggingface_hub import hf_hub_download; import shutil; p=hf_hub_download('$GUARD_HF_REPO', 'prompt_guard_head.onnx'); shutil.copy(p, '/app/models/prompt_guard_head.onnx')"; \
    fi

USER appuser
EXPOSE 8080

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1 --limit-concurrency 20 --timeout-keep-alive 5"]
