import asyncio
import base64
import gzip
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mangum import Mangum

from app.config import get_settings
from app.database import get_session
from app.main import app


@pytest.fixture
def api_app(monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    monkeypatch.setitem(app.dependency_overrides, get_session, lambda: None)
    return app


def test_large_json_response_is_compressed(api_app: FastAPI):
    origin = get_settings().cors_origins[0]
    with TestClient(api_app) as client:
        response = client.get(
            "/openapi.json", headers={"Accept-Encoding": "gzip", "Origin": origin}
        )

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert response.headers["access-control-allow-origin"] == origin
    assert response.json() == api_app.openapi()


def test_small_json_response_is_not_compressed():
    with TestClient(app) as client:
        response = client.get("/health", headers={"Accept-Encoding": "gzip"})

    assert response.status_code == 200
    assert "content-encoding" not in response.headers
    assert response.json() == {"status": "healthy"}


def test_mangum_base64_encodes_gzipped_json(api_app: FastAPI):
    origin = get_settings().cors_origins[0]
    event = {
        "version": "2.0",
        "headers": {"accept-encoding": "gzip", "origin": origin},
        "requestContext": {
            "http": {"method": "GET", "path": "/openapi.json", "sourceIp": "127.0.0.1"}
        },
    }
    with asyncio.Runner() as runner:
        runner.get_loop()  # Mangum runs the ASGI request on the current event loop.
        response = Mangum(api_app, lifespan="off")(event, {})

    assert response["statusCode"] == 200
    assert response["isBase64Encoded"] is True
    assert response["headers"]["content-encoding"] == "gzip"
    assert response["headers"]["access-control-allow-origin"] == origin
    assert json.loads(gzip.decompress(base64.b64decode(response["body"]))) == (
        api_app.openapi()
    )
