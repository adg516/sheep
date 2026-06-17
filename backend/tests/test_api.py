from datetime import date as date_type, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import SQLModel, Session, create_engine, select

from app.core.config import settings
from app.main import app, get_session
from app.models import (
    AppSetting,
    AtomicFact,
    CardState,
    DailyCheckIn,
    DailyPlan,
    FactStatus,
    Grade,
    Question,
    QuestionType,
    Review,
    Source,
    SourceType,
    Task,
    TaskStatus,
    TargetType,
    Topic,
    TopicCategory,
    WeeklyTarget,
)
from app.services.quiz import DDIA_CHAPTER_SETTING_KEY


@pytest.fixture()
def session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


@pytest.fixture()
def client(session):
    def override_session():
        yield session

    app.dependency_overrides[get_session] = override_session
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture()
def auth_headers():
    return {"x-app-password": settings.app_password}


def test_health_does_not_require_password(client):
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_api_routes_require_password(client):
    assert client.get("/api/tasks").status_code == 401
    assert client.get("/api/tasks", headers={"x-app-password": "wrong"}).status_code == 401


def test_create_task_persists_admin_priority_points(client, auth_headers):
    response = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={
            "title": "Pay dentist bill",
            "description": "admin_task",
            "scheduled_date": "2026-05-25",
            "priority_points": 5,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Pay dentist bill"
    assert body["priority_points"] == 5

    listed = client.get("/api/tasks?date=2026-05-25", headers=auth_headers).json()
    assert [task["priority_points"] for task in listed] == [5]


def test_task_priority_points_are_clamped_on_create_and_patch(client, auth_headers):
    low = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Low clamp", "description": "admin_task", "priority_points": 0},
    ).json()
    high = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "High clamp", "description": "admin_task", "priority_points": 99},
    ).json()

    assert low["priority_points"] == 1
    assert high["priority_points"] == 5

    patched = client.patch(
        f"/api/tasks/{low['id']}",
        headers=auth_headers,
        json={"priority_points": 12},
    ).json()
    assert patched["priority_points"] == 5


def test_delete_task_removes_it_from_task_list(client, auth_headers):
    created = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Duplicate cleanup", "scheduled_date": "2026-05-25"},
    ).json()

    response = client.delete(f"/api/tasks/{created['id']}", headers=auth_headers)
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert client.delete(f"/api/tasks/{created['id']}", headers=auth_headers).status_code == 404
    assert client.get("/api/tasks?date=2026-05-25", headers=auth_headers).json() == []


def test_task_date_filter_keeps_sessions_separate(client, auth_headers):
    client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Today", "scheduled_date": "2026-05-25"},
    )
    client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Tomorrow", "scheduled_date": "2026-05-26"},
    )

    listed = client.get("/api/tasks?date=2026-05-25", headers=auth_headers).json()
    assert [task["title"] for task in listed] == ["Today"]


def test_missed_task_stays_incomplete_and_can_be_completed_later(client, auth_headers):
    created = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Carry forward me", "scheduled_date": "2026-05-25"},
    ).json()

    missed = client.post(f"/api/tasks/{created['id']}/miss", headers=auth_headers).json()
    assert missed["status"] == "missed"
    assert missed["completed_at"] is None
    assert missed["scheduled_date"] == "2026-05-25"

    completed = client.post(f"/api/tasks/{created['id']}/complete", headers=auth_headers).json()
    assert completed["status"] == "done"
    assert completed["completed_at"] is not None


def test_complete_task_can_use_card_date_for_backdated_done(client, auth_headers):
    created = client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "Backdated done", "scheduled_date": "2026-06-06"},
    ).json()

    completed = client.post(
        f"/api/tasks/{created['id']}/complete",
        headers=auth_headers,
        json={"completed_at": "2026-06-06T12:00:00"},
    ).json()

    assert completed["status"] == "done"
    assert completed["completed_at"].startswith("2026-06-06T12:00:00")


def test_open_for_date_includes_carried_planned_work_and_admin(client, auth_headers, session):
    admin = Topic(name="Admin", category=TopicCategory.admin, priority_weight=3)
    session.add(admin)
    session.commit()
    session.refresh(admin)
    client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "old work", "description": "work_task", "scheduled_date": "2026-06-05"},
    )
    client.post(
        "/api/tasks",
        headers=auth_headers,
        json={"title": "old admin", "description": "admin_task", "topic_id": admin.id, "scheduled_date": "2026-06-05"},
    )

    listed = client.get("/api/tasks?open_for_date=2026-06-07", headers=auth_headers).json()

    assert {task["title"] for task in listed} == {"old work", "old admin"}


def test_missing_task_status_routes_return_404(client, auth_headers):
    assert client.post("/api/tasks/999999/miss", headers=auth_headers).status_code == 404
    assert client.post("/api/tasks/999999/complete", headers=auth_headers).status_code == 404


def test_daily_settings_clamps_work_task_target(client, auth_headers):
    too_high = client.patch(
        "/api/settings/daily",
        headers=auth_headers,
        json={"date": "2026-05-25", "work_task_target": 100},
    ).json()
    too_low = client.patch(
        "/api/settings/daily",
        headers=auth_headers,
        json={"date": "2026-05-26", "work_task_target": -4},
    ).json()

    assert too_high["work_task_target"] == 6
    assert too_low["work_task_target"] == 0


def test_active_card_date_defaults_to_latest_plan(client, auth_headers, session):
    session.add(
        DailyPlan(
            date=datetime(2026, 5, 25).date(),
            day_type="open_day",
            main_focus={"topic": "DDIA"},
            quiz={"count": 20},
        )
    )
    session.add(
        DailyPlan(
            date=datetime(2026, 5, 26).date(),
            day_type="open_day",
            main_focus={"topic": "LeetCode"},
            quiz={"count": 20},
        )
    )
    session.commit()

    response = client.get("/api/settings/active-card-date", headers=auth_headers)

    assert response.status_code == 200
    assert response.json() == {"date": "2026-05-26"}


def test_active_card_date_patch_persists_over_newer_plans(client, auth_headers, session):
    response = client.patch(
        "/api/settings/active-card-date",
        headers=auth_headers,
        json={"date": "2026-05-25"},
    )
    session.add(
        DailyPlan(
            date=datetime(2026, 5, 27).date(),
            day_type="open_day",
            main_focus={"topic": "Startup"},
            quiz={"count": 20},
        )
    )
    session.commit()

    assert response.status_code == 200
    assert client.get("/api/settings/active-card-date", headers=auth_headers).json() == {"date": "2026-05-25"}
    assert session.get(AppSetting, "active_card_date").value == {"date": "2026-05-25"}


def test_active_card_date_rejects_invalid_date(client, auth_headers):
    response = client.patch(
        "/api/settings/active-card-date",
        headers=auth_headers,
        json={"date": "today"},
    )

    assert response.status_code == 400


def test_focus_areas_expose_priority_and_self_rated_weakness(client, auth_headers, session):
    topic = Topic(name="ML / LLMs", category=TopicCategory.professional, priority_weight=4)
    session.add(topic)
    session.commit()
    session.refresh(topic)

    patched = client.patch(
        f"/api/focus-areas/{topic.id}",
        headers=auth_headers,
        json={"group": "core", "priority": 5, "self_rated_weakness": 4, "active": True},
    )
    listed = client.get("/api/focus-areas", headers=auth_headers)

    assert patched.status_code == 200
    assert patched.json()["priority"] == 5
    assert patched.json()["self_rated_weakness"] == 4
    row = next(item for item in listed.json() if item["topic_id"] == topic.id)
    assert row["group"] == "focus"
    assert row["combined_weakness"] >= 4


def test_delete_focus_area_removes_topic_dependencies(client, auth_headers, session):
    topic = Topic(name="Temporary Area", category=TopicCategory.professional, priority_weight=3)
    session.add(topic)
    session.commit()
    session.refresh(topic)
    source = Source(topic_id=topic.id, title="notes", source_type=SourceType.note, raw_text="fact")
    session.add(source)
    session.commit()
    session.refresh(source)
    fact = AtomicFact(
        source_id=source.id,
        topic_id=topic.id,
        fact_text="x",
        explanation="y",
        status=FactStatus.approved,
    )
    target = WeeklyTarget(
        topic_id=topic.id,
        target_type=TargetType.blocks,
        target_value=1,
        current_period_start=date_type(2026, 6, 15),
    )
    task = Task(topic_id=topic.id, title="temporary task")
    session.add(fact)
    session.add(target)
    session.add(task)
    session.commit()
    session.refresh(fact)
    question = Question(
        fact_id=fact.id,
        topic_id=topic.id,
        prompt="p",
        correct_answer="a",
        explanation="e",
    )
    session.add(question)
    session.commit()
    session.refresh(question)
    session.add(CardState(question_id=question.id))
    session.add(Review(question_id=question.id, user_answer="a", grade=Grade.good, is_correct=True))
    session.commit()

    response = client.delete(f"/api/focus-areas/{topic.id}", headers=auth_headers)

    assert response.status_code == 200
    assert session.get(Topic, topic.id) is None
    assert session.exec(select(WeeklyTarget).where(WeeklyTarget.topic_id == topic.id)).all() == []
    assert session.exec(select(Task).where(Task.topic_id == topic.id)).all() == []
    assert session.exec(select(Source).where(Source.topic_id == topic.id)).all() == []
    assert session.exec(select(AtomicFact).where(AtomicFact.topic_id == topic.id)).all() == []
    assert session.exec(select(Question).where(Question.topic_id == topic.id)).all() == []
    assert session.exec(select(CardState).where(CardState.question_id == question.id)).all() == []
    assert session.exec(select(Review).where(Review.question_id == question.id)).all() == []


def test_startup_deadline_settings_round_trip(client, auth_headers):
    response = client.patch(
        "/api/settings/startup-deadline",
        headers=auth_headers,
        json={"active": True, "deliverable": "demo", "due_date": "2026-05-31"},
    )

    assert response.status_code == 200
    assert response.json() == {"active": True, "deliverable": "demo", "due_date": "2026-05-31"}
    assert client.get("/api/settings/startup-deadline", headers=auth_headers).json()["active"] is True


def test_backfill_completion_endpoint_is_idempotent(client, auth_headers, session):
    topic = Topic(name="LeetCode", category=TopicCategory.professional, priority_weight=5)
    session.add(topic)
    session.commit()
    session.refresh(topic)
    payload = {
        "date": "2026-06-09",
        "topic_id": topic.id,
        "activity_type": "LeetCode",
        "duration_minutes": 40,
        "notes": "yesterday session",
    }

    first = client.post("/api/backfill/completion", headers=auth_headers, json=payload)
    second = client.post("/api/backfill/completion", headers=auth_headers, json=payload)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["task"]["id"] == second.json()["task"]["id"]
    assert len(session.exec(select(Task).where(Task.topic_id == topic.id)).all()) == 1


def test_morning_study_switch_endpoint_returns_updated_plan(client, auth_headers, session):
    session.add(Topic(name="DDIA", category=TopicCategory.professional, priority_weight=5))
    session.add(Topic(name="ML / LLMs", category=TopicCategory.professional, priority_weight=5))
    session.commit()

    generated = client.post("/api/plan/generate?date=2026-06-06", headers=auth_headers)
    response = client.post("/api/plan/morning-study/switch?date=2026-06-06", headers=auth_headers)

    assert generated.status_code == 200
    assert response.status_code == 200
    original_topic = generated.json()["quiz"]["command_items"][0]["morning_study"]["topic"]
    items = response.json()["plan"]["quiz"]["command_items"]
    assert items[0]["kind"] == "morning-study"
    assert items[0]["morning_study"]["topic"] != original_topic
    assert [item["kind"] for item in items].count("morning-study") == 1


def test_checkin_upserts_same_day_instead_of_duplicating(client, auth_headers, session):
    payload = {
        "date": "2026-05-25",
        "sleep_quality": "bad",
        "soreness": "high",
        "work_pressure": "high",
        "notes": "rough",
    }
    first = client.post("/api/checkin", headers=auth_headers, json=payload).json()
    second = client.post(
        "/api/checkin",
        headers=auth_headers,
        json={**payload, "sleep_quality": "good", "notes": "better"},
    ).json()

    assert first["id"] == second["id"]
    assert second["sleep_quality"] == "good"
    assert session.exec(select(DailyCheckIn)).all()[0].notes == "better"
    assert len(session.exec(select(DailyCheckIn)).all()) == 1


def test_ddia_chapter_settings_only_keep_available_chapters(client, auth_headers, session):
    ddia = Topic(name="DDIA", category=TopicCategory.professional, priority_weight=5)
    session.add(ddia)
    session.commit()
    session.refresh(ddia)
    source = Source(topic_id=ddia.id, title="DDIA", source_type=SourceType.book_notes, raw_text="raw")
    session.add(source)
    session.commit()
    session.refresh(source)
    fact = AtomicFact(
        source_id=source.id,
        topic_id=ddia.id,
        fact_text="chapter fact",
        explanation="source backed",
        status=FactStatus.approved,
    )
    session.add(fact)
    session.commit()
    session.refresh(fact)
    session.add(
        Question(
            fact_id=fact.id,
            topic_id=ddia.id,
            question_type=QuestionType.multiple_choice,
            prompt="Ch 2 question",
            correct_answer="answer",
            acceptable_answers=["answer"],
            metadata_json={"chapter": 2},
            explanation="source backed",
        )
    )
    session.commit()

    response = client.patch(
        "/api/settings/ddia-chapters",
        headers=auth_headers,
        json={"chapters": [2, 99, -1]},
    )

    assert response.status_code == 200
    assert response.json()["chapters"] == [2]
    saved = session.get(AppSetting, DDIA_CHAPTER_SETTING_KEY)
    assert saved.value == {"chapters": [2]}


def test_manual_calendar_event_can_be_deleted(client, auth_headers):
    start = datetime(2026, 5, 25, 19, 0)
    created = client.post(
        "/api/calendar/events/manual",
        headers=auth_headers,
        json={
            "title": "Chinese class",
            "start_at": start.isoformat(),
            "end_at": (start + timedelta(hours=1)).isoformat(),
            "source": "manual",
            "tags": ["study"],
        },
    ).json()

    assert client.delete(f"/api/calendar/events/{created['id']}", headers=auth_headers).status_code == 200
    assert client.get("/api/calendar/events?date=2026-05-25", headers=auth_headers).json() == []


def test_import_mcq_jsonl_api_creates_source_backed_question(client, auth_headers, session):
    text = "\n".join(
        [
            '{"id":"api-ddia-1","source":"DDIA","chapter":3,"question":"What is a log?","choices":["History","Cache"],"answer":"History","answer_index":0,"explanation":"A log is append-only."}'
        ]
    )
    response = client.post(
        "/api/import/mcq-jsonl",
        headers=auth_headers,
        json={"text": text, "topic_name": "DDIA", "source_title": "DDIA import"},
    )

    assert response.status_code == 200
    assert response.json()["created_questions"] == 1
    question = session.exec(select(Question)).one()
    fact = session.exec(select(AtomicFact)).one()
    assert question.external_id == "api-ddia-1"
    assert question.metadata_json["chapter"] == 3
    assert question.correct_choice == "A"
    assert fact.status == FactStatus.approved


def test_import_mcq_jsonl_api_updates_overlapping_external_id(client, auth_headers, session):
    first = (
        '{"id":"ddia2-overlap-1","chapter":1,"question":"Which workload fits OLTP?",'
        '"choices":[{"label":"A","text":"Big scans"},{"label":"B","text":"Point reads and writes"}],'
        '"correct_choice":"B","answer":"Point reads and writes","explanation":"Old explanation",'
        '"source_page_start":3,"source_page_end":4}'
    )
    second = (
        '{"id":"ddia2-overlap-1","chapter":1,"question":"Which workload is most characteristic of OLTP?",'
        '"choices":[{"label":"A","text":"Large analytical scans"},{"label":"B","text":"Many small point reads and writes"}],'
        '"correct_choice":"B","answer":"Many small point reads and writes","explanation":"Updated explanation",'
        '"source_page_start":5,"source_page_end":6}'
    )

    created = client.post(
        "/api/import/mcq-jsonl",
        headers=auth_headers,
        json={"text": first, "topic_name": "DDIA", "source_title": "DDIA overlap"},
    ).json()
    updated = client.post(
        "/api/import/mcq-jsonl",
        headers=auth_headers,
        json={"text": second, "topic_name": "DDIA", "source_title": "DDIA overlap"},
    ).json()

    questions = session.exec(select(Question)).all()
    question = questions[0]
    fact = session.exec(select(AtomicFact)).one()
    assert created["created_questions"] == 1
    assert updated["updated_existing"] == 1
    assert len(questions) == 1
    assert question.prompt == "Which workload is most characteristic of OLTP?"
    assert question.correct_answer == "Many small point reads and writes"
    assert question.explanation == "Updated explanation"
    assert question.metadata_json["source_page_start"] == 5
    assert fact.fact_text.endswith("Answer: Many small point reads and writes")


def test_import_chinese_notes_api_creates_enriched_deck_question(client, auth_headers, session):
    text = (
        '{"id":"cn-notes-api-1","source_pages":[1],"category":"greetings","tags":["vocab"],'
        '"difficulty":1,"question_type":"multiple_choice","question":"What does this mean?",'
        '"context_zh":"\\u4f60\\u597d","context_pinyin":"n\\u01d0 h\\u01ceo",'
        '"choices":["Hello","Goodbye"],"answer":"Hello","answer_index":0,'
        '"explanation":"Basic greeting.","vocab_breakdown":[{"zh":"\\u4f60\\u597d","pinyin":"n\\u01d0 h\\u01ceo","english":"hello"}],'
        '"grammar_breakdown":[]}'
    )

    response = client.post(
        "/api/import/chinese-notes-jsonl",
        headers=auth_headers,
        json={"text": text},
    )

    assert response.status_code == 200
    assert response.json()["created_questions"] == 1
    topic = session.exec(select(Topic).where(Topic.name == "Chinese Notes")).one()
    question = session.exec(select(Question)).one()
    assert topic.category == TopicCategory.language
    assert question.external_id == "cn-notes-api-1"
    assert question.metadata_json["context_zh"] == "\u4f60\u597d"
    assert question.metadata_json["vocab_breakdown"][0]["english"] == "hello"


def test_quiz_today_serializes_tap_answer_payload_and_excludes_free_text(client, auth_headers, session):
    topic = Topic(name="Chinese Notes", category=TopicCategory.language, priority_weight=4)
    session.add(topic)
    session.commit()
    session.refresh(topic)
    session.add(
        Question(
            fact_id=1,
            topic_id=topic.id,
            prompt="Free text should not appear",
            correct_answer="typed",
            acceptable_answers=["typed"],
            explanation="old",
        )
    )
    session.add(
        Question(
            fact_id=2,
            topic_id=topic.id,
            question_type=QuestionType.multiple_choice,
            prompt="Pick a greeting",
            correct_answer="Hello",
            acceptable_answers=["Hello", "A"],
            choices=[{"label": "A", "text": "Hello"}, {"label": "B", "text": "Bye"}],
            correct_choice="A",
            metadata_json={"context_zh": "\u4f60\u597d", "context_pinyin": "n\u01d0 h\u01ceo"},
            explanation="Basic greeting",
        )
    )
    session.commit()

    response = client.get("/api/quiz/today?date=2026-05-25", headers=auth_headers)

    assert response.status_code == 200
    body = response.json()
    assert [question["prompt"] for question in body] == ["Pick a greeting"]
    assert body[0]["display_mode"] == "multiple_choice"
    assert body[0]["answer_type_label"] == "Multiple choice"
    assert body[0]["render_choices"][0] == {"label": "A", "text": "Hello"}


def test_quiz_review_with_client_grade_does_not_call_llm(client, auth_headers, session, monkeypatch):
    topic = Topic(name="DDIA", category=TopicCategory.professional, priority_weight=5)
    session.add(topic)
    session.commit()
    session.refresh(topic)
    source = Source(topic_id=topic.id, title="DDIA", source_type=SourceType.book_notes, raw_text="raw")
    session.add(source)
    session.commit()
    session.refresh(source)
    fact = AtomicFact(
        source_id=source.id,
        topic_id=topic.id,
        fact_text="OLTP uses point reads.",
        explanation="source backed",
        status=FactStatus.approved,
    )
    session.add(fact)
    session.commit()
    session.refresh(fact)
    question = Question(
        fact_id=fact.id,
        topic_id=topic.id,
        question_type=QuestionType.multiple_choice,
        prompt="Which fits OLTP?",
        correct_answer="Point reads",
        acceptable_answers=["Point reads", "A"],
        choices=[{"label": "A", "text": "Point reads"}, {"label": "B", "text": "Long scans"}],
        correct_choice="A",
        explanation="source backed",
    )
    session.add(question)
    session.commit()
    session.refresh(question)

    def explode():
        raise AssertionError("LLM should not be called when is_correct is supplied")

    monkeypatch.setattr("app.main.get_llm", explode)
    response = client.post(
        "/api/quiz/review",
        headers=auth_headers,
        json={
            "question_id": question.id,
            "user_answer": "A",
            "grade": "good",
            "is_correct": True,
        },
    )

    assert response.status_code == 200
    assert response.json()["llm_feedback"]["feedback"] == "Recorded."


def test_generate_plan_persists_retrievable_daily_plan(client, auth_headers, session):
    session.add(Topic(name="DDIA", category=TopicCategory.professional, priority_weight=5))
    session.commit()

    generated = client.post("/api/plan/generate?date=2026-05-25", headers=auth_headers).json()
    fetched = client.get("/api/plan/today?date=2026-05-25", headers=auth_headers).json()

    assert generated["id"] == fetched["id"]
    assert fetched["date"] == "2026-05-25"
    assert fetched["main_focus"]["topic"] == "DDIA"
