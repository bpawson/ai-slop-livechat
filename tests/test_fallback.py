"""Model fallback in the OpenAI client, with the HTTP layer (urllib.request.urlopen) mocked. No network."""
import io
import json
import urllib.error

import pytest

from slopchat import analyze, openai_api, settings

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}


class FakeHTTP:
    """Answers chat completions / transcriptions; models in `missing` get the API's model_not_found error."""

    def __init__(self, missing=(), errors=None):
        self.missing = set(missing)
        self.errors = errors or {}        # model -> (status, error dict)
        self.models: list[str] = []
        self.paths: list[str] = []

    def __call__(self, req, timeout=None):
        path = req.full_url.split("api.openai.com", 1)[1]
        self.paths.append(path)
        if path == "/v1/audio/transcriptions":
            model = "whisper-1" if b'name="model"\r\n\r\nwhisper-1' in req.data else "other"
            self.models.append(model)
            if model in self.missing:
                raise self._err(req, 404, {"message": f"The model `{model}` does not exist or you do not have "
                                                      "access to it.", "type": "invalid_request_error",
                                           "code": "model_not_found", "param": None})
            return self._ok({"segments": [{"start": 0, "end": 1, "text": "hi", "no_speech_prob": 0, "avg_logprob": 0}]})
        body = json.loads(req.data)
        model = body["model"]
        self.models.append(model)
        if model in self.errors:
            status, err = self.errors[model]
            raise self._err(req, status, err)
        if model in self.missing:
            raise self._err(req, 404, {"message": f"The model `{model}` does not exist or you do not have access "
                                                  "to it.", "type": "invalid_request_error",
                                       "code": "model_not_found", "param": None})
        return self._ok({"choices": [{"message": {"content": json.dumps({"ok": True})}}],
                         "usage": {"prompt_tokens": 10, "completion_tokens": 2}})

    @staticmethod
    def _ok(payload):
        class R(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False
        return R(json.dumps(payload).encode())

    @staticmethod
    def _err(req, status, err):
        return urllib.error.HTTPError(req.full_url, status, "error", {}, io.BytesIO(json.dumps({"error": err}).encode()))


@pytest.fixture
def http(monkeypatch):
    openai_api.reset_fallbacks()
    monkeypatch.setattr(settings, "api_key", lambda: "sk-test-not-real")
    monkeypatch.setattr(openai_api.time, "sleep", lambda s: None)
    events = []
    listener = events.append
    openai_api.add_fallback_listener(listener)

    def install(fake):
        monkeypatch.setattr(openai_api.urllib.request, "urlopen", fake)
        fake.events = events
        return fake
    yield install
    openai_api._listeners.remove(listener)
    openai_api.reset_fallbacks()


IMAGE = [{"type": "text", "text": "frame"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AA=="}}]


def test_chat_falls_back_down_the_chain_and_records_it(http):
    fake = http(FakeHTTP(missing={"gpt-5.4-mini"}))
    ledger = openai_api.Ledger()
    assert openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA, 1.0, ledger) == {"ok": True}
    assert fake.models == ["gpt-5.4-mini", "gpt-5-mini"]
    assert list(ledger.rows) == ["gpt-5-mini"]  # spend is booked on the model that answered
    assert [(e["role"], e["model"], e["fallback"]) for e in fake.events] == [("chat", "gpt-5.4-mini", "gpt-5-mini")]
    # the dead model is remembered: the next call goes straight to the fallback, and no second event fires
    openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA, 1.0, ledger)
    assert fake.models[2:] == ["gpt-5-mini"] and len(fake.events) == 1
    assert openai_api.unavailable_models()[0]["model"] == "gpt-5.4-mini"


def test_vision_chain_is_used_for_image_requests(http):
    fake = http(FakeHTTP(missing={"gpt-4.1-mini", "gpt-5.4-mini"}))
    openai_api.chat_json("gpt-4.1-mini", "sys", IMAGE, "moments", SCHEMA, 0.3)
    assert fake.models == ["gpt-4.1-mini", "gpt-5.4-mini", "gpt-4o-mini"]
    assert {e["role"] for e in fake.events} == {"vision"}


def test_every_model_gone_raises_model_unavailable(http):
    http(FakeHTTP(missing=set(settings.MODEL_FALLBACKS["chat"])))
    with pytest.raises(openai_api.ModelUnavailable):
        openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA)


@pytest.mark.parametrize("status,err", [
    (400, {"message": "The model `gpt-5.4-mini` has been deprecated, learn more here: https://...", "code": None}),
    (403, {"message": "Project `proj_x` does not have access to model `gpt-5.4-mini`", "code": "model_not_found"}),
    (400, {"message": "Invalid content type. image_url is only supported by certain models.", "param": "messages"}),
    (400, {"message": "Unsupported value: 'none' is not supported with this model.", "code": "unsupported_value",
           "param": "reasoning_effort"}),
])
def test_model_error_shapes_trigger_fallback(http, status, err):
    fake = http(FakeHTTP(errors={"gpt-5.4-mini": (status, err)}))
    assert openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA) == {"ok": True}
    assert fake.models == ["gpt-5.4-mini", "gpt-5-mini"]


@pytest.mark.parametrize("status,err", [
    (400, {"message": "This model's maximum context length is 128000 tokens. However, your messages resulted in "
                      "130000 tokens.", "code": "context_length_exceeded"}),
    (401, {"message": "Incorrect API key provided", "code": "invalid_api_key"}),
    (400, {"message": "Invalid schema for response_format 'x'", "code": None, "param": "response_format"}),
])
def test_other_errors_do_not_fall_back(http, status, err):
    fake = http(FakeHTTP(errors={"gpt-5.4-mini": (status, err)}))
    with pytest.raises(openai_api.OpenAIError) as e:
        openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA)
    assert not isinstance(e.value, openai_api.ModelUnavailable)
    assert isinstance(e.value, RuntimeError) and f"HTTP {status}" in str(e.value)  # old callers keep working
    assert fake.models == ["gpt-5.4-mini"] and not fake.events


def test_transcription_unavailable_is_reported_and_remembered(http, tmp_path):
    fake = http(FakeHTTP(missing={"whisper-1"}))
    audio = tmp_path / "a.webm"
    audio.write_bytes(b"\x1aE\xdf\xa3")
    with pytest.raises(openai_api.TranscriptionUnavailable):
        openai_api.transcribe(audio, "whisper-1", 10)
    with pytest.raises(openai_api.TranscriptionUnavailable):  # no second round trip
        openai_api.transcribe(audio, "whisper-1", 10)
    assert fake.paths == ["/v1/audio/transcriptions"]
    assert fake.events[0]["role"] == "transcribe" and fake.events[0]["fallback"] is None


def test_cli_analysis_continues_without_speech(http, tmp_path, monkeypatch):
    http(FakeHTTP(missing={"whisper-1"}))
    monkeypatch.setattr(analyze.media, "extract_audio", lambda video, out, start, dur: (out.write_bytes(b"x"), out)[1])
    segs = analyze.transcribe_video(tmp_path / "v.mp4", tmp_path, {"has_audio": True, "duration": 30}, "whisper-1")
    assert segs == [] and not (tmp_path / "transcript.json").exists()


def test_listener_errors_are_swallowed(http):
    def boom(event):
        raise ValueError("listener broke")
    openai_api.add_fallback_listener(boom)
    try:
        http(FakeHTTP(missing={"gpt-5.4-mini"}))
        assert openai_api.chat_json("gpt-5.4-mini", "sys", "text", "x", SCHEMA) == {"ok": True}
    finally:
        openai_api._listeners.remove(boom)
