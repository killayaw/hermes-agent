"""A scoped DeepInfra inference JWT may be rejected by the public catalog."""
from decimal import Decimal
from unittest.mock import MagicMock, patch

import pytest
from agent import model_metadata as mm
from agent.usage_pricing import CanonicalUsage, estimate_usage_cost

BASE = "https://api.deepinfra.com/v1/openai"
MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1214"
TOKEN = "jwt:synthetic-inference-token"


def response(status, payload=None):
    r = MagicMock()
    r.status_code = status
    r.json.return_value = payload
    ctx = MagicMock()
    ctx.__enter__.return_value = r
    return ctx


def test_deepinfra_scoped_jwt_can_price_public_model():
    rejected = response(401)
    catalog = response(200, {"data": [{"id": MODEL, "metadata": {"pricing": {
        "input_tokens": 0.098, "output_tokens": 0.294, "cache_read_tokens": 0.00294,
    }}}]})
    with patch.object(mm.model_metadata_http, "stream", side_effect=[rejected, catalog]) as stream, \
         patch.object(mm, "_endpoint_disk_cache_get", return_value=None):
        result = estimate_usage_cost(
            MODEL, CanonicalUsage(input_tokens=1000, cache_read_tokens=1000, output_tokens=1000),
            provider="deepinfra", base_url=BASE, api_key=TOKEN,
        )
    assert result.status == "estimated"
    assert result.amount_usd == pytest.approx(Decimal("0.00039494"))
    assert stream.call_count == 2
    assert stream.call_args_list[0].kwargs["headers"]["Authorization"] == f"Bearer {TOKEN}"
    assert stream.call_args_list[1].kwargs["headers"] == {}
    assert stream.call_args_list[0].args[0] == stream.call_args_list[1].args[0] == BASE + "/models"
    rejected.__exit__.assert_called_once()


@pytest.mark.parametrize("base,key,status", [
    (BASE, "standard-key", 401),
    (BASE, TOKEN, 403),
    ("https://api.deepinfra.com.example/v1/openai", TOKEN, 401),
    ("https://example.invalid/v1", TOKEN, 401),
])
def test_nonmatching_auth_failure_remains_closed(base, key, status):
    with patch.object(mm.model_metadata_http, "stream", return_value=response(status)) as stream:
        assert mm.fetch_endpoint_model_metadata(base, api_key=key, force_refresh=True) == {}
    stream.assert_called_once()


def test_valid_deepinfra_jwt_catalog_does_not_retry():
    with patch.object(mm.model_metadata_http, "stream", return_value=response(200, {"data": [{"id": MODEL}]})) as stream:
        assert MODEL in mm.fetch_endpoint_model_metadata(BASE, api_key=TOKEN, force_refresh=True)
    stream.assert_called_once()


def test_anonymous_catalog_rejection_stops_without_retrying_other_paths():
    with patch.object(mm.model_metadata_http, "stream", side_effect=[response(401), response(401)]) as stream:
        assert mm.fetch_endpoint_model_metadata(BASE, api_key=TOKEN, force_refresh=True) == {}
    assert stream.call_count == 2
    assert stream.call_args_list[1].kwargs["headers"] == {}
