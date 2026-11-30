import json

import httpx
import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage
from langchain_openai import ChatOpenAI
from wiki_agent.llm import answerer
from wiki_agent.llm.answerer import WikiAnswerer
from wiki_agent.search.fusion import FusedHit


def test_answerer_reports_insufficient_evidence_without_calling_model() -> None:
    model = FakeMessagesListChatModel(responses=[AIMessage(content="unused")])
    result = WikiAnswerer(model).answer("Unknown?", [], layer="wiki")
    assert result.insufficient_evidence is True
    assert result.citations == []
    assert "知识库中没有找到" in result.answer
    assert result.uncertainty and "导入相关资料" in result.uncertainty


def test_evidence_renderer_rejects_too_small_context() -> None:
    model = FakeMessagesListChatModel(responses=[AIMessage(content="unused")])
    hit = FusedHit(
        document_id="sources/manual.md",
        score=1.0,
        channels=("bm25",),
        content="Long evidence",
        metadata={},
    )
    try:
        WikiAnswerer(model, max_evidence_characters=1).answer("Question?", [hit], layer="wiki")
    except ValueError as exc:
        assert "context limit" in str(exc)
    else:
        raise AssertionError("oversized evidence must fail explicitly")


@pytest.mark.parametrize(
    ("base_url", "failure"), [
        ("https://provider.test/v1", None),
        ("https://api.deepseek.com/v1", None),
        ("https://provider.test/v1", "citations"),
        ("https://provider.test/v1", "Invalid JSON"),
    ],
)
def test_stream_previews_text_but_validates_complete_answer(
    monkeypatch: pytest.MonkeyPatch, base_url: str, failure: str | None,
) -> None:
    preview: list[str] = []
    cited = "concepts/safety.md" if failure != "citations" else "concepts/unknown.md"
    parts = ['{"answer":"第一段', f'和第二段","citations":["{cited}"]']
    if failure != "Invalid JSON":
        parts[-1] += "}"
    json_mode = "deepseek.com" in base_url
    monkeypatch.setattr(answerer, "PREVIEW_INTERVAL", 0)

    class Chunks(httpx.SyncByteStream):
        def __iter__(self):
            for index, part in enumerate(parts):
                if index == 1:
                    assert preview == ["第一段"]
                delta: dict[str, object] = {"role": "assistant", "reasoning_content": "private"}
                if json_mode:
                    delta["content"] = part
                else:
                    tool = {"arguments": part}
                    if index == 0:
                        tool["name"] = "AnswerResult"
                    delta["tool_calls"] = [{
                        "index": 0, "id": "call_1", "type": "function", "function": tool,
                    }]
                event = {
                    "id": "mock", "model": "mock", "object": "chat.completion.chunk",
                    "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
                }
                yield f"data: {json.dumps(event)}\n\n".encode()
            yield b"data: [DONE]\n\n"

    def handle(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["stream"] is True
        if json_mode:
            assert body["response_format"] == {"type": "json_object"}
        else:
            assert body["tool_choice"]["function"]["name"] == "AnswerResult"
        return httpx.Response(200, stream=Chunks(), headers={"content-type": "text/event-stream"})

    evidence = FusedHit("concepts/safety.md", 1.0, ("bm25",), "Evidence", {})
    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        model = ChatOpenAI(model="mock", api_key="test-key", base_url=base_url, http_client=client)
        if failure is not None:
            with pytest.raises(ValueError, match=failure):
                WikiAnswerer(model).answer(
                    "怎么做？", [evidence], layer="wiki", on_preview=preview.append,
                )
        else:
            result = WikiAnswerer(model).answer(
                "怎么做？", [evidence], layer="wiki", on_preview=preview.append,
            )
            assert result.answer == "第一段和第二段"
            assert result.citations == [cited]
    assert preview == ["第一段", "第一段和第二段"]
