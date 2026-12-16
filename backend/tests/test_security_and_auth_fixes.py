from datetime import datetime, timezone
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
import pytest

from app.main import app
from app.db.database import get_db
from app.core.config import settings
from app.core.security_crypto import encrypt_string, decrypt_string, _fernet_from_secret


def test_newly_protected_rest_endpoints_require_auth():
    app.dependency_overrides[get_db] = lambda: object()
    try:
        client = TestClient(app)
        endpoints = [
            ("GET", "/api/v1/intelligence/kpis"),
            ("POST", "/api/v1/intelligence/cache/invalidate"),
            ("GET", "/supervisor"),
            ("POST", "/supervisor/workers/email_ai_queue/restart"),
            ("GET", "/api/advanced-analysis/status"),
            ("POST", "/api/advanced-analysis/bulk-start"),
            ("GET", "/api/v1/email-ai/health"),
            ("GET", "/api/v1/email-ai/audit"),
            ("POST", "/api/v1/email-ai/cleanup"),
            ("GET", "/api/v1/whatsapp-ai/templates"),
            ("GET", "/api/v1/whatsapp-ai/campaigns"),
            ("GET", "/api/v1/ai-content/session/status"),
            ("POST", "/api/v1/ai-content/session/start"),
            ("POST", "/api/v1/ai-content/session/close"),
        ]
        for method, path in endpoints:
            resp = client.request(method, path)
            assert resp.status_code == 401, f"{method} {path} returned {resp.status_code}"
    finally:
        app.dependency_overrides.clear()


def test_websockets_reject_missing_token():
    client = TestClient(app)
    for ws_path in [
        "/ws/events",
        "/ws/analysis-updates",
        "/ws/intelligence-updates",
        "/ws/campaigns/test-campaign",
        "/ws/search/test-job",
    ]:
        with pytest.raises(WebSocketDisconnect) as exc:
            with client.websocket_connect(ws_path) as ws:
                ws.receive_text()
        assert exc.value.code == 4003


def test_encryption_key_and_secret_key_fallback(monkeypatch):
    monkeypatch.setattr(settings, "ENCRYPTION_KEY", None)
    legacy_cipher = encrypt_string("smtp-secret-1")
    assert decrypt_string(legacy_cipher) == "smtp-secret-1"

    monkeypatch.setattr(settings, "ENCRYPTION_KEY", "custom-encryption-key-for-tests")
    new_cipher = encrypt_string("smtp-secret-2")
    assert decrypt_string(new_cipher) == "smtp-secret-2"
    # Legacy ciphertext encrypted with SECRET_KEY still decrypts when ENCRYPTION_KEY is set
    assert decrypt_string(legacy_cipher) == "smtp-secret-1"


def test_repository_and_worker_imports():
    from app.repositories.lead_repository import LeadRepository
    from app.repositories.job_repository import JobRepository
    from app.services.ai.ai_worker import AIQueueWorker

    assert LeadRepository is not None
    assert JobRepository is not None
    assert AIQueueWorker is not None
