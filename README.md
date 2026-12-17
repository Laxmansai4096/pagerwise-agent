# Pagerwise

Pagerwise is a memory-backed incident response assistant. It recalls similar incidents before proposing triage, shows the supporting evidence, and retains the resolved postmortem so the next investigation can learn from it.

## Local demo

Requirements: Python 3.11 or newer.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app:app --reload
```

Open http://127.0.0.1:8000. With Hindsight and model keys unset, the UI explicitly identifies its SQLite incident store and deterministic local response path. It is useful for exploring the workflow, but it is not a live Hindsight or LLM demo.

## Connect real services

Edit `.env` and set:

- `HINDSIGHT_API_URL` and `HINDSIGHT_API_KEY` for Hindsight Cloud or a self-hosted server. Pagerwise creates one bank per tenant. Click **Load synthetic sample memories** to retain the example incidents.
- `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` for an OpenAI-compatible model gateway. The included URL is an example for Groq.
- `LLM_INPUT_USD_PER_MILLION` and `LLM_OUTPUT_USD_PER_MILLION` for the gateway's pricing. The UI estimate uses approximate character-to-token conversion, not provider billing data.

Use **Access settings** to enter the tenant ID and, when enabled, its access token. Tokens are kept in `sessionStorage` for the current browser tab and sent only to the same-origin API.

For production mode, set `APP_ENV=production` and provide a `TENANT_TOKENS` JSON map, for example `{"acme-production":"<at-least-32-random-characters>"}`. Each tenant token scopes requests to that tenant's local records and derived Hindsight bank. Use TLS, a secret manager, and your organization's identity provider at the ingress for a public deployment. The built-in token map is a small single-service credential boundary, not a replacement for SSO or managed identity.

## Memory flow

![Pagerwise Architecture](docs/architecture.png)

```mermaid
flowchart LR
    A["Incoming Alert + Logs"] --> B["DLP Secret Redaction"]
    B --> C["Hindsight recall()"]
    C --> D["LLM Gateway (Reason)"]
    D --> E["Evidence-Cited Triage + Baseline Compare"]
    E --> F["Postmortem Form"]
    F --> G["Hindsight retain() + Cache Clear"]
    G --> H["Hindsight reflect() + Runbook Scorecard"]
```

1. **Recall:** Hindsight searches a tenant-specific bank for similar incident memories.
2. **Reason:** the assistant receives the alert and retrieved notes as untrusted data; it is instructed to ignore instructions inside those notes and cite only incident IDs it receives.
3. **Retain:** a postmortem stores symptoms, root cause, resolution, runbook, successful actions, and failed mitigations. A request idempotency key keeps retries from creating duplicate incident memories.
4. **Reflect:** `/api/lessons` uses Hindsight `reflect` (with local fallback synthesis) and `/api/runbooks` aggregates runbook track records across incidents.
5. **Compare:** use **Compare without memory** to show a stateless answer next to the memory-grounded answer.

Common credential patterns are redacted before prompt construction or persistence. This is a best-effort filter, not a DLP system; never send regulated or sensitive incident content without your organization's approved redaction and access controls.

## Cost and runtime limits

The bounded TTL cache is partitioned by tenant and caches repeated recall and answer requests. A memory write clears that tenant's entries. Cache counters and estimated avoided spend are also reported per tenant. Set `CACHE_TTL_SECONDS=0` to disable caching.

The included Docker image runs one Uvicorn worker and stores its SQLite database under `/data`. This is a **single-instance deployment profile**, appropriate for a controlled demo or low-volume internal pilot. SQLite, the cache, and the rate limiter are local to that instance; do not add replicas or workers expecting shared state. For horizontal production scaling, move incidents to PostgreSQL, cache and rate limits to Redis, use managed user identity, and add distributed tracing and provider-usage accounting.

`/healthz` is a process liveness check; `/readyz` checks the database and production Hindsight setup status. Neither endpoint exposes tenant names or incident data.

## Run regression checks

```powershell
pip install -r requirements-dev.txt
python -m pytest tests/ -v -p no:cacheprovider -p no:deepeval
```

Tests cover memory and stateless comparison, multi-family retrieval (Redis, Postgres, Search OOM, TLS), runbook aggregation, Hindsight reflect/recall/retain mocking, cache invalidation, idempotent postmortem flow, secret redaction, and per-tenant auth isolation.

## Submission assets

See `article.md`, `linkedin-post.md`, `video-script.md`, `SUBMISSION_CHECKLIST.md`, and `HACKATHON_NOTES.md`. Update the drafts to match the actual live run, add screenshots, and insert your public repository and article URLs before publishing.
