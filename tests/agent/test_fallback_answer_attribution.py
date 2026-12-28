"""A fallback reply retains its own route, never the session's next-turn pick."""
from types import SimpleNamespace

import pytest

from agent.message_metadata import FALLBACK_ANSWER, replay_metadata_fields, stamp_fallback_answer
from tests.fakes.fake_llm_provider import Error, FakeLLMServer, Text, write_hermes_home


@pytest.mark.parametrize("named", [False, True])
def test_fallback_answer_survives_reload_then_primary_recovers(tmp_path, monkeypatch, named):
    from persistence.conversation.messages import TranscriptRead
    from persistence_assembly import open_persistence, profile_scope
    from run_agent import AIAgent

    with FakeLLMServer([Error(status=429, retry_after=0), Text("primary recovered")]) as primary, \
         FakeLLMServer([Text("fallback answer one"), Text("fallback answer two")]) as fallback:
        # A same-model fallback to a different named custom provider reports both routes,
        # even though both transports use the generic custom adapter.
        primary_model, fallback_model = ("same-model", "same-model") if named else ("primary-model", "fallback-model")
        extra_config = ""
        if named:
            extra_config = (f"providers:\n  primary-lab:\n    name: Primary Lab\n    base_url: {primary.base_url}\n"
                            f"    models: [{primary_model}]\n  backup-lab:\n    name: Backup Lab\n"
                            f"    base_url: {fallback.base_url}\n    models: [{fallback_model}]\n")
        home = write_hermes_home(tmp_path / ".hermes", primary.base_url, extra_config=extra_config)
        monkeypatch.setenv("HERMES_HOME", str(home))
        db = open_persistence(profile_scope(home=home))
        agent = AIAgent(model=primary_model, provider="custom", base_url=primary.base_url, api_key="fake-key",
                        quiet_mode=True, skip_context_files=True, skip_memory=True, enabled_toolsets=["todo"],
                        persistence=db, session_id="fallback-test",
                        reasoning_config={"enabled": True, "effort": "high"},
                        fallback_model={"provider": "custom", "model": fallback_model,
                                        "base_url": fallback.base_url, "api_key": "fake-fallback-key"})
        agent._api_max_retries = 1
        try:
            first = agent.run_conversation("first question")
            assert first["completed"] and first["model"] == fallback_model
            second = agent.run_conversation("second question", conversation_history=first["messages"])
            assert second["completed"] and second["model"] == fallback_model
            # The cooldown allowed the second turn to use the fallback; now the primary is eligible.
            agent._rate_limited_until = 0
            third = agent.run_conversation("third question", conversation_history=second["messages"])
            assert third["completed"] and third["model"] == primary_model
        finally:
            agent.close()
            db.close()

        reopened = open_persistence(profile_scope(home=home))
        try:
            rows = [row.as_wire_row() for row in reopened.messages.read_transcript("fallback-test", TranscriptRead())]
            assistants = [m for m in rows if m["role"] == "assistant" and m["content"]]
            assert [m["content"] for m in assistants] == ["fallback answer one", "fallback answer two", "primary recovered"]
            expected = {"requested_model": primary_model, "requested_provider": "custom:primary-lab" if named else "custom",
                        "served_model": fallback_model, "served_provider": "custom:backup-lab" if named else "custom"}
            assert [m["display_metadata"][FALLBACK_ANSWER] for m in assistants[:2]] == [expected, expected]
            assert FALLBACK_ANSWER not in (assistants[2].get("display_metadata") or {})
            assert replay_metadata_fields(assistants[0])["display_metadata"][FALLBACK_ANSWER] == expected
        finally:
            reopened.close()
        assert len(primary.main_requests()) == 2
        assert len(fallback.main_requests()) == 2
        # Model-facing prompt is unchanged: display metadata must never leak upstream.
        for request in [*primary.main_requests(), *fallback.main_requests()]:
            assert all("display_metadata" not in m for m in request["messages"])


@pytest.mark.parametrize("pre", [False, True])
def test_pre_agent_or_in_agent_fallback_is_attributed(pre):
    primary = {"model": "same-model", "provider": "primary"}
    agent = SimpleNamespace(model="same-model", provider="backup", _pre_agent_fallback=pre,
                            _provider_fallback_active=not pre, _pre_agent_primary_route=primary, _primary_runtime=primary)
    msg = {"role": "assistant", "content": "answer", "display_metadata": {"existing": True}}
    stamp_fallback_answer(agent, msg)
    assert msg["display_metadata"] == {"existing": True, FALLBACK_ANSWER: {
        "requested_model": "same-model", "requested_provider": "primary",
        "served_model": "same-model", "served_provider": "backup"}}


@pytest.mark.parametrize("state", [
    {"_fallback_activated": True},  # temporary /model --once, not a provider fallback
    {"_provider_fallback_active": False},
    {"_provider_fallback_active": True, "model": "primary", "provider": "primary"},
    {"_provider_fallback_active": True, "_primary_runtime": None},
])
def test_no_false_badge_for_nonfallback_or_unknown_route(state):
    agent = SimpleNamespace(**{"model": "backup", "provider": "backup",
                            "_primary_runtime": {"model": "primary", "provider": "primary"}, **state})
    msg = {"role": "assistant", "content": "answer"}
    stamp_fallback_answer(agent, msg)
    assert "display_metadata" not in msg


def test_unidentified_same_model_custom_route_does_not_claim_named_provider():
    agent = SimpleNamespace(model="same-model", provider="custom", requested_provider="custom",
                            base_url="http://unconfigured-backup.invalid/v1", _provider_fallback_active=True,
                            _primary_runtime={"model": "same-model", "provider": "custom",
                                              "base_url": "http://unconfigured-primary.invalid/v1",
                                              "custom_entry": None})
    msg = {"role": "assistant", "content": "answer"}
    stamp_fallback_answer(agent, msg)
    assert "display_metadata" not in msg
