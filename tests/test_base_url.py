"""OPENAI_BASE_URL (provider hedge): the default is exactly the old https://api.openai.com, and an override reaches
every request path. urllib.request.urlopen is mocked: no network, no key needed."""
import io
import json

import pytest

from slopchat import openai_api, settings

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}


class Capture:
    def __init__(self):
        self.urls: list[str] = []
        self.auth: list[str] = []

    def __call__(self, req, timeout=None):
        self.urls.append(req.full_url)
        self.auth.append(req.get_header("Authorization"))
        if req.full_url.endswith("/moderations"):
            payload = {"results": [{"flagged": False}]}
        else:
            payload = {"choices": [{"message": {"content": json.dumps({"ok": True})}}],
                       "usage": {"prompt_tokens": 1, "completion_tokens": 1}}

        class R(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False
        return R(json.dumps(payload).encode())


@pytest.fixture
def cap(monkeypatch):
    openai_api.reset_fallbacks()
    monkeypatch.setattr(settings, "api_key", lambda: "sk-test-not-real")
    c = Capture()
    monkeypatch.setattr(openai_api.urllib.request, "urlopen", c)
    yield c
    openai_api.reset_fallbacks()


def test_default_base_url_is_unchanged(cap, monkeypatch):
    monkeypatch.delenv("OPENAI_BASE_URL", raising=False)
    assert openai_api.API == "https://api.openai.com" and openai_api.base_url() == openai_api.API
    monkeypatch.setenv("OPENAI_BASE_URL", "   ")  # a blank pasted line means "default"
    assert openai_api.base_url() == "https://api.openai.com"
    openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA)
    openai_api.moderate(["hi"])
    assert cap.urls == ["https://api.openai.com/v1/chat/completions", "https://api.openai.com/v1/moderations"]
    assert cap.auth == ["Bearer sk-test-not-real"] * 2  # the key handling is untouched


@pytest.mark.parametrize("raw", ["https://gateway.example.com/v1", "https://gateway.example.com/v1/",
                                 "https://gateway.example.com"])
def test_base_url_override_reaches_every_request(cap, monkeypatch, raw):
    monkeypatch.setenv("OPENAI_BASE_URL", raw)
    assert openai_api.base_url() == "https://gateway.example.com"
    openai_api.chat_json("some-model", "sys", "text", "x", SCHEMA)
    assert cap.urls == ["https://gateway.example.com/v1/chat/completions"]


def test_base_url_keeps_a_path_prefix(monkeypatch):
    monkeypatch.setenv("OPENAI_BASE_URL", "https://openrouter.example/api/v1")
    assert openai_api.base_url() == "https://openrouter.example/api"
