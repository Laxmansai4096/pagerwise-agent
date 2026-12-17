# Pagerwise demo video — 3 minutes

## 0:00–0:25 — Intro

**Show:** Pagerwise incident console and active checkout alert.

“Hi, I’m [name]. I built Pagerwise, an incident response agent that remembers what the team learned from earlier outages. The idea is simple: when production is degraded, the next engineer should not have to rediscover the last fix—or repeat the last failed mitigation.”

## 0:25–0:50 — The problem

**Show:** Synthetic alert: checkout p95 at 4.8 seconds, Redis connection timeouts after deploy. Click **Compare without memory** and show the generic answer next to the empty evidence panel.

“This alert sounds familiar, but a stateless assistant sees only these symptoms. It cannot know that we previously traced this pattern to clients being created per task, or that increasing Redis maxclients only moved the failure to worker file descriptors.”

## 0:50–2:25 — Live demo

**Show:** Click **Investigate with memory**. Walk through the evidence panel and cited triage plan next to the stateless baseline.

“Pagerwise asks Hindsight to recall related incident memories before calling the model through the configured LLM gateway. Here it found two Redis incidents across different services. Notice the response recommends checking connected clients, pool wait time, and file descriptors. It also calls out the mitigation that failed. The memory sources are visible alongside the recommendation, so the operator can judge whether they apply.”

**Show:** Click **Add postmortem** (or **Mark as resolved & retain**). Review symptoms, cause, resolution, worked, and failed fields—and optionally mention automatic secret redaction. Click **Save to memory**.

“After resolution, the postmortem is retained synchronously with its runbook and service metadata. That write clears the short-lived caches and updates our Runbook Track Record and Hindsight `reflect` lessons immediately.”

**Show:** Scroll briefly to **Memory explorer** (`#memory`) to show the updated Runbook Track Record and Synthesized Lessons, then switch scenarios or re-run the related alert and repeat it once to show the cache hit and latency drop.

“Now the new investigation can retrieve the incident we just added. If I repeat the exact request, the bounded cache can serve it without another model call. The panel shows the gateway, cache status, and a rough spend estimate.”

## 2:25–3:00 — Takeaway

**Show:** Return to the learning loop and memory evidence panel.

“The most important design choice was preserving what failed, not only the root cause. Hindsight gives Pagerwise persistent recall across incidents; the postmortem makes each resolution useful to the next shift. The agent suggests and cites. The engineer still verifies the live system and chooses what to change.”

## Recording checklist

- Configure Hindsight and the LLM gateway before recording to show real retain/recall and live model output.
- Use a clean demo bank and non-sensitive incident data.
- Show the source label, retrieved incident evidence, retain confirmation, and cache hit.
- Record at 1080p or better; increase editor/browser zoom and close unrelated tabs.

## Video title ideas

- My Incident Agent Remembers the Fix That Failed
- Turning Postmortems Into Searchable Incident Memory
- How Hindsight Helps an Agent Triage Redis Outages
- An SRE Agent That Learns After Every Incident
- From Alert to Memory: A Pagerwise Walkthrough
