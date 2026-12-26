from smartcrawl.v2.types import ConcurrencyCheck, CreditUsage, QueueStatusResponse, TokenUsage


class TestUsageTypes:
    def test_self_hosted_server_without_concurrency_limit(self):
        check = ConcurrencyCheck(concurrency=3, max_concurrency=None)
        status = QueueStatusResponse(
            jobs_in_queue=3,
            active_jobs_in_queue=3,
            waiting_jobs_in_queue=0,
            max_concurrency=None,
        )
        assert check.max_concurrency is None
        assert status.max_concurrency is None

    def test_concurrency_check_model(self):
        cc = ConcurrencyCheck(concurrency=3, max_concurrency=10)
        assert cc.concurrency == 3
        assert cc.max_concurrency == 10

    def test_credit_usage_model(self):
        cu = CreditUsage(remaining_credits=123)
        assert isinstance(cu.remaining_credits, int)
        assert cu.remaining_credits == 123

    def test_token_usage_model(self):
        tu = TokenUsage(remaining_tokens=10)
        assert tu.remaining_tokens == 10

