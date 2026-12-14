import time
from datetime import timedelta

import pytest

from app.models import BotLog, ChatbotConfig, Contact, KnowledgeChunk, Message, utcnow
from app.routers import chatbot as chatbot_router
from app.services import chatbot
from app.services.openai_client import AIError
from app.services.webreader import Page
from tests.conftest import connect_whatsapp
from tests.test_auth_tenancy import tid
from tests.test_webhook_inbox import incoming, signed

KEY = "sk-test-very-secret"


class FakeAI:
    def __init__(self):
        self.reply, self.needs_human, self.error, self.calls, self.during = "Open 10 to 8.", False, None, [], None

    def embed(self, key, texts, dims):
        return [[1.0 if ("price" in t.lower()) == (i == 0) else 0.0 for i in range(dims)] for t in texts]

    def chat(self, key, model, messages, schema, timeout=25):
        self.calls.append(messages)
        if self.during:
            self.during()
        if self.error:
            raise self.error
        return {"reply": self.reply, "needs_human": self.needs_human}, 100, 20


@pytest.fixture
def ai(monkeypatch):
    f = FakeAI()
    monkeypatch.setattr(chatbot, "embed", f.embed)
    monkeypatch.setattr(chatbot, "chat_json", f.chat)

    def models(key):
        if key == "bad":
            raise AIError("OpenAI rejected the API key.")
        return ["gpt-x"]
    monkeypatch.setattr(chatbot_router, "list_chat_models", models)
    return f


@pytest.fixture
def bot(admin, tenant_a, db, fake_meta, ai):
    """tenant_a with WhatsApp connected and a working bot."""
    t = tid(tenant_a)
    admin.put(f"/api/admin/tenants/{t}/features", json={"chatbot": True})
    connect_whatsapp(db, t)
    assert tenant_a.put("/api/chatbot", json={"openai_api_key": KEY}).status_code == 200
    r = tenant_a.post("/api/chatbot/sources/text", json={"title": "Timings", "content": "We are open 10 am to 8 pm daily."})
    assert r.status_code == 201, r.text
    assert tenant_a.put("/api/chatbot", json={"enabled": True}).json()["enabled"] is True
    return tenant_a


def say(client, text, wamid, age=0):
    p = incoming(text, wamid)
    p["entry"][0]["changes"][0]["value"]["messages"][0]["timestamp"] = str(int(time.time()) - age)
    assert signed(client, p).status_code == 200


def texts(fake_meta):
    return [s[2] for s in fake_meta.sent if s[0] == "text"]


def test_setup_rules_and_key_never_returned(admin, tenant_a, db, ai):
    admin.put(f"/api/admin/tenants/{tid(tenant_a)}/features", json={"chatbot": True})
    assert tenant_a.put("/api/chatbot", json={"enabled": True}).status_code == 400  # no key
    assert tenant_a.put("/api/chatbot", json={"openai_api_key": "bad"}).status_code == 400
    r = tenant_a.put("/api/chatbot", json={"openai_api_key": KEY})
    assert r.json()["has_own_key"] is True and KEY not in r.text
    assert KEY not in tenant_a.get("/api/chatbot").text
    assert KEY not in db.get(ChatbotConfig, tid(tenant_a)).openai_key_enc
    assert tenant_a.put("/api/chatbot", json={"enabled": True}).status_code == 400  # no knowledge


def test_bot_replies_from_knowledge(bot, db, fake_meta, ai):
    say(bot, "kab khulta hai?", "w1")
    assert texts(fake_meta) == ["Open 10 to 8."]
    prompt = ai.calls[0][0]["content"]
    assert "open 10 am to 8 pm" in prompt and "Alpha Shop" in prompt
    say(bot, "kab khulta hai?", "w1")  # Meta re-delivers: no second answer
    assert len(ai.calls) == 1
    assert bot.get("/api/chatbot").json()["stats"]["answered"] == 1


def test_handoff_pauses_and_stays_unread(bot, db, fake_meta, ai):
    ai.needs_human = True
    say(bot, "where is my order", "w1")
    assert texts(fake_meta) == [chatbot.DEFAULT_HANDOFF]
    say(bot, "hello??", "w2")
    assert len(ai.calls) == 1  # a person has to take over now
    c = db.query(Contact).one()
    assert c.unread_count == 2
    assert bot.get(f"/api/inbox/{c.id}/messages").json()["bot"] == "paused"
    assert bot.post(f"/api/inbox/{c.id}/bot", json={"paused": False}).json()["bot"] == "on"
    ai.needs_human = False
    say(bot, "timing?", "w3")
    assert len(ai.calls) == 2


def test_team_reply_pauses_bot(bot, db, fake_meta, ai):
    say(bot, "hi", "w1")
    c = db.query(Contact).one()
    assert bot.post(f"/api/inbox/{c.id}/reply", json={"text": "Robin here"}).status_code in (200, 201)
    say(bot, "ok thanks", "w2")
    assert len(ai.calls) == 1


def test_manual_pause_not_shortened_by_reply(bot, db, fake_meta, ai):
    say(bot, "hi", "w1")
    c = db.query(Contact).one()
    bot.post(f"/api/inbox/{c.id}/bot", json={"paused": True})
    bot.post(f"/api/inbox/{c.id}/reply", json={"text": "hello"})
    assert chatbot.is_paused(db, c.id, utcnow() + timedelta(days=30))


def test_stop_and_keywords_win_over_ai(bot, db, fake_meta, ai):
    bot.post("/api/auto-replies", json={"keyword": "price", "reply_text": "Rs 100"})
    say(bot, "price", "w1")
    say(bot, "STOP", "w2")
    assert ai.calls == [] and texts(fake_meta)[0] == "Rs 100"


def test_silent_cases(admin, bot, db, fake_meta, ai):
    say(bot, "old message", "w1", age=7200)
    assert ai.calls == []
    bot.put("/api/chatbot", json={"enabled": False})
    say(bot, "hi", "w2")
    assert ai.calls == []
    bot.put("/api/chatbot", json={"enabled": True, "daily_limit": 1})
    say(bot, "hi", "w3")
    say(bot, "hi again", "w4")
    assert len(ai.calls) == 1
    bot.put("/api/chatbot", json={"daily_limit": 100})
    admin.put(f"/api/admin/tenants/{tid(bot)}/features", json={"chatbot": False})
    say(bot, "hi 3", "w5")
    assert len(ai.calls) == 1


def test_ai_failure_keeps_message_in_inbox(bot, db, fake_meta, ai):
    ai.error = AIError("No credit left")
    say(bot, "hi", "w1")
    assert texts(fake_meta) == []
    assert db.query(Message).filter_by(direction="in").count() == 1
    assert bot.get("/api/chatbot").json()["last_error"] == "No credit left"


def test_person_taking_over_while_ai_thinks(bot, db, fake_meta, ai):
    def take_over():
        c = db.query(Contact).one()
        chatbot.pause(db, c.tenant_id, c.id, 4)
        db.commit()
    ai.during = take_over
    say(bot, "hi", "w1")
    assert texts(fake_meta) == []
    db.expire_all()
    assert db.query(BotLog).one().outcome == "skipped"


def test_knowledge_is_isolated(admin, bot, tenant_b, db, ai):
    admin.put(f"/api/admin/tenants/{tid(tenant_b)}/features", json={"chatbot": True})
    src = bot.get("/api/chatbot/sources").json()[0]["id"]
    assert tenant_b.get("/api/chatbot/sources").json() == []
    assert tenant_b.delete(f"/api/chatbot/sources/{src}").status_code == 404
    assert tenant_b.post(f"/api/chatbot/sources/{src}/refresh").status_code in (400, 404)
    assert chatbot.search(db, tid(tenant_b), [1.0] * chatbot.DIMS) == []


def test_website_source_refresh_and_delete(bot, db, ai, monkeypatch):
    body = "Our price list: shirts are Rs 500. " * 10
    monkeypatch.setattr(chatbot_router, "read_site", lambda url: [Page("https://x.com/", "X", body),
                                                                  Page("https://x.com/b", "X", body)])
    s = bot.post("/api/chatbot/sources/website", json={"url": "x.com"}).json()
    assert s["pages"] == 2 and s["chunks"] == 1  # identical text stored once
    before = db.query(KnowledgeChunk).filter_by(source_id=s["id"]).count()

    def boom(*a):
        raise AIError("down")
    monkeypatch.setattr(chatbot, "embed", boom)
    assert bot.post(f"/api/chatbot/sources/{s['id']}/refresh").status_code == 400
    db.expire_all()
    assert db.query(KnowledgeChunk).filter_by(source_id=s["id"]).count() == before  # old knowledge kept
    monkeypatch.setattr(chatbot_router, "read_site", lambda url: [Page("https://x.com/", "X", "Loading")])
    r = bot.post("/api/chatbot/sources/website", json={"url": "x.com"})
    assert r.status_code == 400 and "JavaScript" in r.json()["detail"]
    for src in bot.get("/api/chatbot/sources").json():
        assert bot.delete(f"/api/chatbot/sources/{src['id']}").status_code == 200
    assert bot.get("/api/chatbot").json()["enabled"] is False  # nothing left to answer from


def test_test_chat_sends_nothing(bot, fake_meta, ai):
    r = bot.post("/api/chatbot/test", json={"messages": [{"role": "user", "content": "timing?"}]})
    assert r.json()["reply"] == "Open 10 to 8." and fake_meta.sent == []


def test_split_text_limits():
    parts = chatbot.split_text("word " * 2000 + "\nshort line")
    assert all(0 < len(p) <= chatbot.CHUNK_CHARS for p in parts)
    assert "".join(parts).count("word") == 2000
