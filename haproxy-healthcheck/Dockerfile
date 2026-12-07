ARG PYTHON_VERSION=3.10.13
FROM python:${PYTHON_VERSION}-alpine

WORKDIR /app

COPY requirements/base-freeze.txt /app/requirements.txt
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export PIP_CERT=/run/secrets/proxy_ca; fi; \
    pip install --no-cache-dir -r /app/requirements.txt

COPY --chown=nobody *.py /app/

USER nobody

CMD "/app/check.py"
