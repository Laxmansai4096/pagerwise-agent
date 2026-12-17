import app as pagerwise

EVAL_CASES = [
    (
        "checkout-api",
        "p95 latency 4.8s with RedisConnectionError max clients reached after deploy",
        {"INC-2418", "INC-2381"},
    ),
    (
        "cart-service",
        "Redis pool wait time exceeded 2s and checkout 503s during traffic burst",
        {"INC-2381", "INC-2418"},
    ),
    (
        "session-store",
        "OOM command not allowed when used memory > maxmemory and login redirects",
        {"INC-2490"},
    ),
    (
        "search-worker",
        "Search results stale and container search-worker OOMKilled exit code 137 during reindex",
        {"INC-2512", "INC-2530"},
    ),
    (
        "search-worker",
        "Heap climbed linearly during nightly catalog sync scroll cursor OOMKilled",
        {"INC-2530"},
    ),
    (
        "orders-db",
        "504 timeouts relation orders waiting on AccessExclusiveLock remaining connection slots reserved",
        {"INC-2604"},
    ),
    (
        "billing-api",
        "500 errors DuplicatePreparedStatement prepared statement _pg3_0 already exists PgBouncer",
        {"INC-2619"},
    ),
    (
        "auth-gateway",
        "Canary 502 Bad Gateway SSL CERTIFICATE_VERIFY_FAILED unable to get local issuer certificate",
        {"INC-2705"},
    ),
]

HARD_NEGATIVES = [
    ("billing-worker", "Quantum entanglement of orange bicycles across billing nodes"),
    ("dns-resolver", "BGP route flap on upstream transit provider in eu-west-1"),
]


def test_local_retrieval_precision_and_hard_negatives(tmp_path, monkeypatch):
    """Verify Top-1 accuracy across all 4 incident families and rejection of unrelated queries."""
    db_file = tmp_path / "eval.sqlite3"
    monkeypatch.setattr(pagerwise, "DB_PATH", db_file)
    monkeypatch.setattr(pagerwise, "HINDSIGHT_URL", "")
    pagerwise.initialize_database()

    top1_hits = 0
    for service, alert, expected_ids in EVAL_CASES:
        memories = pagerwise.local_recall(f"Service: {service}\nAlert: {alert}", "demo-acme")
        assert memories, f"Expected recall match for {service}"
        if memories[0]["id"] in expected_ids:
            top1_hits += 1

    assert top1_hits == len(EVAL_CASES)

    for service, alert in HARD_NEGATIVES:
        memories = pagerwise.local_recall(f"Service: {service}\nAlert: {alert}", "demo-acme")
        assert memories == [], f"Expected zero false positives for hard negative: {alert}"
