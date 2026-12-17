# Hindsight Helped My Incident Agent Remember a Failed Redis Fix

When checkout latency climbs to five seconds, the on-call engineer does not need another blank chat window. They need the one detail someone learned during the last Redis saturation incident: raising the connection limit made things worse because worker file descriptors ran out.

That is the problem Pagerwise is built around. It searches past incident reports before suggesting a triage plan, shows the evidence it found, and turns each resolved incident into memory for the next investigation. The persistent memory layer is [Hindsight](https://github.com/vectorize-io/hindsight); its [agent memory documentation](https://hindsight.vectorize.io/) explains the `retain`, `recall`, and `reflect` operations at the heart of the flow.

## The incident is not the hard part

Most engineering teams already have incident information. It is in postmortems, chat threads, runbooks, dashboards, and someone's memory. The expensive part is finding the relevant piece while customers are still waiting.

Pagerwise narrows that gap to one workflow. An engineer submits an alert and service name. The backend asks Hindsight for related incident memories, passes those memories with the current symptoms through an OpenAI-compatible LLM gateway, and returns a cautious, ordered triage plan. The UI keeps the recalled evidence beside the answer. Once the incident is resolved, the engineer records root cause, resolution, and which mitigation failed; Pagerwise retains that account in the same bank.

The data flow is intentionally visible:

![Pagerwise Architecture](docs/architecture.png)

```text
Alert (DLP-redacted) → Hindsight recall → evidence-grounded response → postmortem → Hindsight retain
                                    ↘ bounded cache      ↑ LLM gateway             ↓
                                                                           Hindsight reflect + runbooks
```

That visibility matters. If the answer says “check Redis pool saturation,” the engineer should be able to see which earlier incidents support it. A recommendation without provenance is just another confident paragraph.

## Why I used a memory bank instead of a pile of summaries

The incident reports are not interchangeable facts. “Connections increased” means something different when the cause was a client-per-task bug than when the cause was a retry loop. The resolution matters too: restarting workers did not fix the retry incident, and increasing `maxclients` did not fix the checkout incident.

Pagerwise stores the complete incident narrative as a contextual memory: symptoms, service, root cause, resolution, runbook, what worked, and what failed. Recall runs against the active alert, not just a service name. Hindsight can retrieve relevant facts across separate reports, which gives the agent a chance to connect an old cart service incident to a new checkout alert.

The essential call is small:

```python
result = client.recall(
    bank_id=tenant_bank_id(tenant_id),
    query=f"Service: {service}\nAlert: {alert}",
    budget="mid",
    max_tokens=1800,
)
```

The query includes symptoms because engineers rarely describe an incident using the same title twice. The budget is bounded to keep the recall step useful without sending an unbounded history into the model.

## The useful detail is often what failed

The seed scenario is a checkout service with high p95 latency, rising 5xxs, and Redis connection timeouts after a release. The first related report says a new async fan-out created a client for every task and bypassed the shared pool. A second report says unbounded retries did the same kind of damage. Both point toward checking connection counts and pool reuse; both warn against treating restarts or a larger Redis limit as the fix.

The response should therefore be specific, but conditional:

![Pagerwise side-by-side triage comparison and Hindsight memory evidence panel](docs/screenshot-triage-comparison.png)

```text
1. Check connected_clients, pool wait time, and worker file descriptors.
2. Correlate symptom onset with the latest deploy.
3. Verify process-scoped pool reuse and bounded retries.
4. If impact is active and timing matches, prepare rollback and verify recovery.
```

Those steps are not a claim that the agent has inspected production or executed a command. The answer says what to check and cites the incidents that motivate the checks. The engineer remains responsible for validating live telemetry and following change controls.

The next step is the learning loop. A postmortem is retained with a stable document ID and explicit context:

```python
client.retain(
    bank_id=bank_id,
    content=record_text(record),
    context="Resolved production incident postmortem",
    document_id=record["id"],
    metadata={"incident_id": record["id"], "service": record["service"]},
    retain_async=False,
)
```

Keeping the “worked” and “failed” fields is deliberate. A root cause alone tells the next responder what happened. The mitigation history tells them what is worth trying first and what should not be repeated.

To make the learning curve visible across incidents, Pagerwise also pairs `recall` with `reflect` and a runbook track-record view:

```python
response = client.reflect(
    bank_id=tenant_bank_id(tenant_id),
    query="Summarize recurring failure patterns, reliable runbooks, and failed mitigations.",
    budget="mid",
)
```

Instead of leaving postmortems as isolated documents, `reflect` synthesizes cross-incident rules while the UI groups outcomes by runbook (`RB-REDIS-07`, `RB-PG-12`, `RB-SEARCH-03`) and provides a side-by-side **Compare without memory** baseline against a stateless prompt.

![Pagerwise Memory Explorer showing synthesized cross-incident lessons and runbook track record](docs/screenshot-memory-explorer.png)

## Memory needs a cost budget

An incident assistant can accidentally spend money on repeated prompts during an active event. Pagerwise uses a bounded, time-limited cache for identical recall queries and identical model requests. The cache is capped by entry count and expires quickly. Saving a new postmortem clears that tenant's cache, so a newly learned resolution is not hidden behind an old answer.

Model calls go through one OpenAI-compatible gateway configuration. That makes it possible to use a low-cost hosted model such as Groq or a centrally managed gateway without changing the incident workflow. The UI reports cache hits and a rough avoided-cost estimate. That estimate is an operational indicator, not a billing statement; actual cost depends on provider prices and token accounting.

There is also an explicit local demo mode. It uses a small SQLite incident library when the Hindsight URL is unset, and the UI labels that source instead of implying Hindsight was contacted. Common credential patterns are redacted before prompts and persistence; that filter is only a best-effort guard, so real incident data still needs an organization-approved DLP policy. This makes the interaction easy to run on a laptop while keeping the production memory path honest.

## What I learned

First, memory needs a useful write format. “Incident resolved” is not enough. Symptoms, cause, resolution, and failed attempts each improve the next recall.

Second, retrieved memory should remain visible. Citations and an evidence panel help the engineer decide whether an old incident is actually relevant.

Third, a memory write changes the answer space. Cache invalidation after a postmortem is part of correctness, not just performance tuning.

Finally, incident agents should make uncertainty legible. A match is a lead to investigate, not authorization to change production. The agent can shorten the search for a known failure pattern while leaving the operator in control.

Each tenant gets a derived Hindsight bank and isolated local records. Production mode requires per-tenant bearer tokens, and the API applies a request limit. This is still a single-instance deployment profile: SQLite, the cache, and rate limits are process-local. Scaling out requires shared database and cache services. The longer-term opportunity is to connect this workflow to authenticated incident systems, service ownership, and runbook links, while preserving tenant boundaries and access controls. The memory layer stays central: without it, every outage starts as a blank prompt. With it, each postmortem can make the next response more informed. For background on [why persistent agent memory matters](https://vectorize.io/what-is-agent-memory), see Vectorize's overview. Built with [Code.in](https://code.in/) as part of my engineering workflow.
