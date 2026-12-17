# Submission checklist

## Required build and demo

- [x] Hindsight is the intended persistent memory backend; code uses its Python client for `retain`, `recall`, and `reflect`.
- [x] Explain memory architecture in `README.md` and `article.md`.
- [x] Show memory evidence, learning loop, Runbook Track Record, synthesized lessons, and cache/gateway status in the UI.
- [x] Use bounded TTL caching and configurable OpenAI-compatible LLM gateway.
- [x] Compare memory-grounded and stateless responses side-by-side in the UI.
- [x] Scope Hindsight banks, local records, and cache metrics by tenant; protect API routes with per-tenant bearer tokens when configured.
- [x] Expand synthetic dataset to 8 incidents across 4 failure families (`Redis`, `Search OOM`, `Postgres`, `Edge mTLS`) and verify 8/8 retrieval precision (`tests/test_retrieval_eval.py`).
- [x] Pass all 12 regression and retrieval checks (`tests/test_api.py` + `tests/test_retrieval_eval.py`).
- [x] Run `pip install -r requirements.txt` and configure live Hindsight Cloud (`MEMHACK1218`) + Groq credentials in `.env`.
- [x] Verify live Hindsight `retain`, `recall`, `reflect`, and Groq `openai/gpt-oss-120b` end-to-end (`3,228.5ms` live vs `0.6ms` cached).
- [x] Run the live browser demo sequence in `README.md`; capture 2 UI screenshots for `article.md`.
- [ ] Download and use the required Band AI desktop app (`https://www.band.ai`).
- [x] Push clean GitHub repository (confirm `.env` and `*.sqlite3` are ignored).
- [ ] Record and publish a 2–5 minute public YouTube demo video with a 16:9 thumbnail.
- [ ] Give judges the live project demo.

## Each team member — content guide

- [x] Add live screenshots + architecture diagram to `article.md`, publish publicly (Dev.to/Medium/Hashnode), and verify zero "hackathon" mentions. (Published: https://dev.to/laxman_sai_4096/hindsight-helped-my-incident-agent-remember-a-failed-redis-fix-3ppc)
- [ ] Insert your GitHub URL into `linkedin-post.md` (currently 712 chars; keep strictly under 800 chars with `@Code.in` and zero "hackathon" mentions).
- [ ] Add a first comment on LinkedIn linking `https://github.com/vectorize-io/hindsight`.
- [ ] Share the article as a Link post on `r/aiagents`, `r/llmdevs`, `r/aimemory`, or `r/sideproject`.
- [ ] Confirm public article, LinkedIn post, video, and repository URLs on submission.

## Demo story (60 seconds)

1. Start with active alert `INC-2894` (`checkout-api`) and click **Compare without memory** to show generic stateless advice next to Hindsight-grounded triage (`INC-2418`, `INC-2381`).
2. Highlight the evidence panel and failed mitigation warning (`increasing maxclients exhausted worker file descriptors`).
3. Click **Add postmortem** (include a sample secret to show DLP redaction), then click **Save to memory**.
4. Scroll to **Memory explorer** (`#memory`) to show the updated **Runbook Track Record** and **Synthesized Lessons (`reflect`)**.
5. Switch scenarios (e.g., `orders-db` lock storm) and repeat an alert to show cache hit + latency drop (`~0.4ms`).
