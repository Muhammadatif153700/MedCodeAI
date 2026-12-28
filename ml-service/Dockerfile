FROM python:3.14.7-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1

COPY requirements.txt ./
RUN python -m pip install --no-cache-dir --only-binary=:all: -r requirements.txt && python -m pip check
COPY app ./app
COPY render_models.py ./

# Render's runtime secret files are readable by group 1000.
RUN groupadd -g 1000 medcodeai && useradd -u 1000 -g medcodeai medcodeai
USER medcodeai
EXPOSE 10000
CMD ["python", "render_models.py"]
