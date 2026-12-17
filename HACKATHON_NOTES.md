# Build notes and recommendations

## What the supplied material says to optimize for

- Hindsight is mandatory. Make retain/recall behavior visible in the live demo; it carries 25% of judging.
- The app has a local fallback, so live judging must be done with Hindsight credentials configured and the sample memories explicitly retained into the tenant bank.
- Keep one polished operational workflow. Innovation and visible learning matter more than a broad multi-agent architecture.
- Submission content is part of eligibility for the content contest: one public article and social post per member, plus one public team video.
- Use English. Keep “hackathon” out of article titles/bodies and social posts per the content guide.

## How the FDE training maps to Pagerwise

- The multi-agent A2A lab shows why a specialist boundary can help when multiple systems/frameworks need to cooperate. Pagerwise currently stays a focused single service; split it into agents only when you have real independent sources such as a ticket specialist and a metrics specialist.
- The Memory Bank lab emphasizes stable user identity and memory scope across conversations. Pagerwise uses an explicit Hindsight bank ID; for a real multi-team deployment, create tenant- or team-scoped banks and enforce authorization before recall/retain.
- The Agent Gateway and Model Armor lab reinforces zero-trust egress, prompt-injection checks, and sensitive-data boundaries. Before indexing real postmortems, redact secrets and customer data, authenticate users, and put model traffic behind an approved gateway with safety controls.
- The observability lab's traces and tool-call spans are a good next step. Add request IDs and spans for recall latency, model latency, cache hit/miss, retained-memory outcomes, and failure states before production use.

## Highest-value improvements completed and next steps

1. **Completed:** Expanded the synthetic incident library to 8 records across 4 failure families (`Redis`, `Search OOM`, `Postgres`, `Edge mTLS`) and added automated precision/hard-negative checks (`tests/test_retrieval_eval.py`, 8/8 Top-1 accuracy).
2. **Completed:** Added runbook outcome aggregation (`/api/runbooks`), Hindsight `reflect` cross-incident lesson synthesis (`/api/lessons`), DLP redaction count badges, and per-stage latency telemetry (`recall`, `llm`, `total` ms).
3. Integrate real runbook links and incident-system webhooks (PagerDuty/Slack) so citations lead to operator-approved procedures.
4. Replace the built-in token map with the organization's managed identity provider and add approved enterprise DLP controls before importing production postmortems.
5. Replace the character-based cost estimate with provider-reported usage and an auditable pricing table.
6. Add OpenTelemetry spans for recall latency, model latency, cache outcomes, and retain success. Avoid claiming MTTR improvements until measured.

## Demo integrity

The included alerts and eight historical reports are synthetic. Local mode is labeled as a demo backend. Do not present those records, sample IDs, cache estimates, or generated output as real production data or measured incident outcomes.
