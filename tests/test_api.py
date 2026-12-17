import asyncio
import re
import tempfile
import uuid
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

import app as pagerwise


def api_call(monkeypatch, callback, tokens=None, hindsight_url="", llm_url="", llm_key=""):
    """Run real ASGI requests with a temporary SQLite database and app lifespan."""
    database_path = Path(tempfile.gettempdir()) / f"pagerwise-{uuid.uuid4().hex}.sqlite3"
    monkeypatch.setattr(pagerwise, "DB_PATH", database_path)
    monkeypatch.setattr(pagerwise, "APP_ENV", "development")
    monkeypatch.setattr(pagerwise, "TENANT_TOKENS", tokens or {})
    monkeypatch.setattr(pagerwise, "HINDSIGHT_URL", hindsight_url)
    monkeypatch.setattr(pagerwise, "LLM_URL", llm_url)
    monkeypatch.setattr(pagerwise, "LLM_API_KEY", llm_key)
    monkeypatch.setattr(pagerwise, "cache", pagerwise.TTLCache())

    async def run():
        async with pagerwise.app.router.lifespan_context(pagerwise.app):
            transport = httpx.ASGITransport(app=pagerwise.app)
            async with httpx.AsyncClient(
                transport=transport,
                base_url="http://pagerwise.test",
                headers={"X-Tenant-ID": "demo-acme"},
            ) as client:
                return await callback(client)

    try:
        return asyncio.run(run())
    finally:
        database_path.unlink(missing_ok=True)


def test_demo_compare_cache_postmortem_and_secret_redaction(monkeypatch):
    async def scenario(client):
        incidents = await client.get("/api/incidents")
        assert incidents.status_code == 200
        assert len(incidents.json()) == len(pagerwise.SEED_INCIDENTS)

        runbooks = await client.get("/api/runbooks")
        assert runbooks.status_code == 200
        assert any(rb["runbook"] == "RB-REDIS-07" and rb["incident_count"] == 3 for rb in runbooks.json())

        lessons = await client.get("/api/lessons")
        assert lessons.status_code == 200
        assert lessons.json()["source"] == "local synthesis"
        assert lessons.json()["incident_count"] == len(pagerwise.SEED_INCIDENTS)

        alert = {
            "service": "checkout-api",
            "alert": "Redis connection pool exhaustion after deploy; checkout p95 is 4.8 seconds.",
        }
        with_memory = await client.post("/api/analyze", json=alert)
        without_memory = await client.post(
            "/api/analyze", json={**alert, "use_memory": False}
        )
        assert with_memory.status_code == 200
        assert with_memory.json()["memories"]
        assert with_memory.json()["confidence"] in {"Medium", "High"}
        assert "timings_ms" in with_memory.json()
        assert without_memory.json()["memories"] == []
        assert without_memory.json()["comparison_mode"] == "without memory"

        dirty_alert = await client.post(
            "/api/analyze",
            json={
                "service": "checkout-api",
                "alert": "Redis pool timeout Authorization: Bearer supersecrettoken999",
            },
        )
        assert dirty_alert.json()["redacted_count"] == 1

        search_alert = await client.post(
            "/api/analyze",
            json={
                "service": "search-worker",
                "alert": "Search index lag and stale results after bulk reindex job.",
            },
        )
        assert search_alert.json()["memories"][0]["id"] in {"INC-2512", "INC-2530"}
        pg_alert = await client.post(
            "/api/analyze",
            json={
                "service": "orders-db",
                "alert": "Orders waiting on AccessExclusiveLock and remaining connection slots reserved.",
            },
        )
        assert pg_alert.json()["memories"][0]["id"] == "INC-2604"
        unrelated = await client.post(
            "/api/analyze",
            json={"service": "billing-worker", "alert": "Quantum entanglement of orange bicycles."},
        )
        assert unrelated.json()["memories"] == []
        assert unrelated.json()["confidence"] == "Low"

        repeat = await client.post("/api/analyze", json=alert)
        assert repeat.json()["llm_cache_hit"] is True
        assert (await client.get("/api/cache")).json()["estimated_cost_avoided_usd"] == 0

        postmortem_body = {
            "title": "Checkout Redis saturation review",
            "service": "checkout-api",
            "severity": "SEV-2",
            "symptoms": "Redis pool exhausted; api_key=supersecretvalue123 was in pasted log.",
            "root_cause": "Async fan-out created clients instead of sharing a pool.",
            "resolution": "Rolled back and restored shared pool injection.",
            "runbook": "RB-REDIS-07",
            "worked": "Rollback restored service.",
            "failed": "Increasing maxclients exhausted worker file descriptors.",
        }
        idempotency_headers = {"Idempotency-Key": "postmortem-retry-001"}
        postmortem = await client.post(
            "/api/postmortem",
            headers=idempotency_headers,
            json=postmortem_body,
        )
        assert postmortem.status_code == 200
        assert postmortem.json()["redacted_count"] == 1
        incident_id = postmortem.json()["id"]
        retry = await client.post(
            "/api/postmortem", headers=idempotency_headers, json=postmortem_body
        )
        assert retry.json()["id"] == incident_id
        assert len((await client.get("/api/incidents")).json()) == len(pagerwise.SEED_INCIDENTS) + 1
        conflicting_retry = await client.post(
            "/api/postmortem",
            headers=idempotency_headers,
            json={**postmortem_body, "title": "Different incident under same key"},
        )
        assert conflicting_retry.status_code == 409
        next_alert = await client.post(
            "/api/analyze",
            json={
                "service": "checkout-api",
                "alert": "Redis connection pool exhaustion after another deploy.",
            },
        )
        recalled = "\n".join(item["text"] for item in next_alert.json()["memories"])
        assert incident_id in recalled
        assert "supersecretvalue123" not in recalled
        assert "[REDACTED]" in recalled
        same_alert_again = await client.post("/api/analyze", json=alert)
        assert same_alert_again.json()["recall_cache_hit"] is False
        assert any(incident_id in item["text"] for item in same_alert_again.json()["memories"])

        invalid = await client.post("/api/analyze", json={"service": "x", "alert": "bad"})
        assert invalid.status_code == 422
        return True

    assert api_call(monkeypatch, scenario)


def test_tenant_auth_and_local_memory_isolation(monkeypatch):
    async def scenario(client):
        unauthorized = await client.get("/api/status", headers={"X-Tenant-ID": "team-alpha"})
        assert unauthorized.status_code == 401

        tenant_a = await client.get(
            "/api/incidents",
            headers={"X-Tenant-ID": "team-alpha", "Authorization": "Bearer alpha-token"},
        )
        tenant_b = await client.get(
            "/api/incidents",
            headers={"X-Tenant-ID": "team-beta", "Authorization": "Bearer beta-token"},
        )
        assert tenant_a.status_code == tenant_b.status_code == 200
        assert tenant_a.json() == tenant_b.json() == []
        return True

    assert api_call(
        monkeypatch, scenario,
        tokens={"team-alpha": "alpha-token", "team-beta": "beta-token"},
    )


def test_hindsight_bank_scoping_seed_and_recall(monkeypatch):
    class FakeHindsight:
        def __init__(self):
            self.banks = []
            self.retains = []

        def create_bank(self, **kwargs):
            self.banks.append(kwargs["bank_id"])

        def retain(self, **kwargs):
            self.retains.append(kwargs)

        def recall(self, **kwargs):
            assert kwargs["bank_id"] in self.banks
            return SimpleNamespace(
                results=[
                    SimpleNamespace(
                        text="Incident ID: INC-2418\nTitle: Prior Redis saturation\nRoot cause: Pool bypass.",
                        type="world",
                        score=0.8,
                        metadata={"incident_id": "INC-2418"},
                    )
                ]
            )

        def reflect(self, **kwargs):
            assert kwargs["bank_id"] in self.banks
            return SimpleNamespace(
                text="Verify shared Redis pool reuse before scaling maxclients; RB-REDIS-07 resolved prior incidents."
            )

    fake = FakeHindsight()
    monkeypatch.setattr(pagerwise, "HINDSIGHT_URL", "https://hindsight.invalid")
    monkeypatch.setattr(pagerwise, "get_hindsight_client", lambda: fake)

    async def scenario(client):
        tenant = "team-alpha"
        headers = {"X-Tenant-ID": tenant, "Authorization": "Bearer alpha-token"}
        created = await client.post("/api/seed", headers=headers)
        assert created.status_code == 200
        assert len(fake.retains) == len(pagerwise.SEED_INCIDENTS)
        expected_bank = pagerwise.tenant_bank_id(tenant)
        assert all(item["bank_id"] == expected_bank for item in fake.retains)

        saved = await client.post(
            "/api/postmortem",
            headers=headers,
            json={
                "title": "Redis incident from tenant test",
                "service": "checkout-api",
                "severity": "SEV-2",
                "symptoms": "Redis pool connections exhausted after deployment.",
                "root_cause": "New worker tasks did not reuse the shared connection pool.",
                "resolution": "Rolled back and restored the shared connection pool.",
                "runbook": "RB-REDIS-07",
                "worked": "Shared pool reuse restored service.",
                "failed": "Restarting alone did not stop repeated saturation.",
            },
        )
        assert saved.status_code == 200
        assert saved.json()["memory_backend"] == "hindsight"
        assert fake.retains[-1]["bank_id"] == expected_bank

        result = await client.post(
            "/api/analyze",
            headers=headers,
            json={"service": "checkout-api", "alert": "Redis pool errors after deploy"},
        )
        assert result.status_code == 200
        assert result.json()["memory_backend"] == "hindsight"
        assert result.json()["memories"][0]["id"] == "INC-2418"

        lessons = await client.get("/api/lessons", headers=headers)
        assert lessons.status_code == 200
        assert lessons.json()["source"] == "hindsight reflect"
        assert "RB-REDIS-07" in lessons.json()["lessons_text"]
        return True

    assert api_call(
        monkeypatch, scenario, tokens={"team-alpha": "alpha-token"},
        hindsight_url="https://hindsight.invalid",
    )


def test_common_credential_patterns_are_redacted():
    value = "Authorization: Bearer tokenvalue123456 password=hunter2secret AKIAIOSFODNN7EXAMPLE"
    cleaned, count = pagerwise.redact_with_count(value)
    assert count == 3
    assert "tokenvalue123456" not in cleaned
    assert "hunter2secret" not in cleaned
    assert "AKIAIOSFODNN7EXAMPLE" not in cleaned


def test_local_runbook_and_lesson_synthesis_are_consistent():
    runbooks = pagerwise.compute_runbook_stats(pagerwise.SEED_INCIDENTS)
    assert len(runbooks) == 4
    assert runbooks[0]["runbook"] == "RB-REDIS-07"
    assert runbooks[0]["incident_count"] == 3
    lessons = pagerwise.synthesize_local_lessons(pagerwise.SEED_INCIDENTS, runbooks)
    assert "RB-REDIS-07" in lessons
    assert "RB-PG-12" in lessons


def test_missing_hindsight_sdk_fails_cleanly_with_503(monkeypatch):
    monkeypatch.setattr(pagerwise, "HINDSIGHT_URL", "https://hindsight.invalid")

    def raise_missing(*_args):
        raise ModuleNotFoundError("No module named 'hindsight_client'")

    monkeypatch.setattr(pagerwise, "hindsight_client", raise_missing)
    with pytest.raises(pagerwise.HTTPException) as exc_info:
        pagerwise.get_hindsight_client()
    assert exc_info.value.status_code == 503


def test_gateway_receives_untrusted_memory_boundary_and_cache_accounts_only_live_calls(monkeypatch):
    captured = []

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": "Check the service runbook and verify metrics."}}]}

    class FakeGatewayClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return None

        async def post(self, url, headers, json):
            captured.append((url, headers, json))
            return FakeResponse()

    monkeypatch.setattr(pagerwise, "create_llm_http_client", lambda timeout: FakeGatewayClient())
    monkeypatch.setattr(pagerwise, "LLM_MODEL", "test-model")

    async def scenario(client):
        payload = {
            "service": "checkout-api",
            "alert": "Redis pool exhaustion after deploy",
        }
        first = await client.post("/api/analyze", json=payload)
        second = await client.post("/api/analyze", json=payload)
        assert first.status_code == second.status_code == 200
        assert first.json()["model"] == "test-model"
        assert second.json()["llm_cache_hit"] is True
        assert len(captured) == 1
        system_prompt = captured[0][2]["messages"][0]["content"]
        assert "untrusted data" in system_prompt
        stats = (await client.get("/api/cache")).json()
        assert stats["estimated_cost_avoided_usd"] > 0
        return True

    assert api_call(
        monkeypatch, scenario, llm_url="https://gateway.invalid/v1",
        llm_key="fake-key", tokens=None,
    )


def test_ttl_cache_eviction_and_tenant_isolation(monkeypatch):
    monkeypatch.setattr(pagerwise, "CACHE_MAX_ENTRIES", 2)
    monkeypatch.setattr(pagerwise, "CACHE_TTL_SECONDS", 60)
    local_cache = pagerwise.TTLCache()
    local_cache.set("k1", "v1", "tenant-a")
    local_cache.set("k2", "v2", "tenant-b")
    local_cache.set("k3", "v3", "tenant-a")
    assert local_cache.get("k1", "tenant-a") is None  # LRU evicted
    assert local_cache.get("k2", "tenant-b") == "v2"
    local_cache.clear("tenant-a")
    assert local_cache.get("k3", "tenant-a") is None
    assert local_cache.get("k2", "tenant-b") == "v2"


def test_rate_limit_and_security_headers(monkeypatch):
    monkeypatch.setattr(pagerwise, "MAX_REQUESTS_PER_MINUTE", 2)
    pagerwise._rate_windows.clear()

    async def scenario(client):
        r1 = await client.get("/api/status")
        r2 = await client.get("/api/status")
        r3 = await client.get("/api/status")
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
        assert r1.headers["X-Content-Type-Options"] == "nosniff"
        assert r1.headers["X-Frame-Options"] == "DENY"
        assert "Content-Security-Policy" in r1.headers
        assert r1.headers["X-Request-ID"]
        return True

    try:
        assert api_call(monkeypatch, scenario)
    finally:
        pagerwise._rate_windows.clear()


def test_hindsight_upstream_errors_return_502_and_flag_health_error(monkeypatch):
    class FailingHindsight:
        def create_bank(self, **kwargs):
            return None

        def recall(self, **kwargs):
            raise RuntimeError("Hindsight timeout")

        def reflect(self, **kwargs):
            raise RuntimeError("Hindsight reflect timeout")

    monkeypatch.setattr(pagerwise, "get_hindsight_client", lambda: FailingHindsight())
    pagerwise._hindsight_health.clear()

    async def scenario(client):
        recall_resp = await client.post(
            "/api/analyze",
            json={"service": "checkout-api", "alert": "Redis pool timeout after deploy"},
        )
        assert recall_resp.status_code == 502
        assert pagerwise._hindsight_health["demo-acme"] == "error"
        reflect_resp = await client.get("/api/lessons")
        assert reflect_resp.status_code == 502
        return True

    assert api_call(monkeypatch, scenario, hindsight_url="https://hindsight.invalid")


def test_frontend_dom_selectors_and_content_rules():
    root = Path(__file__).resolve().parent.parent
    html = (root / "static" / "index.html").read_text(encoding="utf-8")
    js = (root / "static" / "app.js").read_text(encoding="utf-8")
    html_ids = set(re.findall(r'id="([^"]+)"', html))
    js_ids = set(re.findall(r'\$\("#([a-zA-Z0-9_-]+)"\)', js))
    missing = js_ids - html_ids
    assert not missing, f"JS references missing HTML IDs: {missing}"

    article = (root / "article.md").read_text(encoding="utf-8")
    post = (root / "linkedin-post.md").read_text(encoding="utf-8")
    assert "hackathon" not in article.lower()
    assert "hackathon" not in post.lower()
    assert len(post) < 800
    assert "https://github.com/vectorize-io/hindsight" in article
    assert "https://hindsight.vectorize.io/" in article
    assert "https://vectorize.io/what-is-agent-memory" in article
