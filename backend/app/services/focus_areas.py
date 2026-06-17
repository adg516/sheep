from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlmodel import Session, select

from app.models import (
    AppSetting,
    AtomicFact,
    CardState,
    Question,
    Review,
    Source,
    Task,
    TaskStatus,
    Topic,
    TopicCategory,
    WeeklyTarget,
)


FOCUS_AREA_SETTINGS_KEY = "focus_area_settings"
STARTUP_DEADLINE_SETTING_KEY = "startup_deadline"

FOCUS_GROUPS = ("focus", "exploration")
LEGACY_FOCUS_GROUPS = {"core": "focus", "secondary": "focus"}

DEFAULT_FOCUS_AREAS = [
    {"name": "DDIA", "group": "focus", "category": TopicCategory.professional, "priority": 5, "weakness": 3},
    {"name": "LeetCode", "group": "focus", "category": TopicCategory.professional, "priority": 5, "weakness": 3},
    {"name": "Chinese", "group": "focus", "category": TopicCategory.language, "priority": 4, "weakness": 3},
    {"name": "ML / LLMs", "group": "focus", "category": TopicCategory.professional, "priority": 4, "weakness": 4},
    {"name": "Hindi", "group": "focus", "category": TopicCategory.language, "priority": 2, "weakness": 4},
    {"name": "Spanish", "group": "focus", "category": TopicCategory.language, "priority": 2, "weakness": 4},
    {"name": "Meditation study", "group": "focus", "category": TopicCategory.language, "priority": 3, "weakness": 3},
    {"name": "Useful/boring reading", "group": "focus", "category": TopicCategory.creative, "priority": 2, "weakness": 3},
    {
        "name": "Computational psychiatry / health-tech",
        "group": "exploration",
        "category": TopicCategory.other,
        "priority": 2,
        "weakness": 3,
    },
    {"name": "NYC restaurants", "group": "exploration", "category": TopicCategory.social, "priority": 1, "weakness": 2},
    {"name": "Bidet reviews", "group": "exploration", "category": TopicCategory.creative, "priority": 1, "weakness": 2},
    {"name": "Fun reading", "group": "exploration", "category": TopicCategory.creative, "priority": 2, "weakness": 2},
]

FOCUS_ALIASES = {
    "meditation": {"group": "focus", "weakness": 3},
    "fun reading": {"group": "exploration", "weakness": 2},
    "bidet reviews": {"group": "exploration", "weakness": 2},
    "startup": {"group": "focus", "weakness": 3},
}


def normalized_name(value: str | None) -> str:
    return (value or "").strip().lower()


def clamp_points(value: Any, default: int = 3) -> int:
    try:
        return max(1, min(5, int(value)))
    except (TypeError, ValueError):
        return default


def normalize_focus_group(value: Any, default: str = "focus") -> str:
    group = str(value or default).lower()
    group = LEGACY_FOCUS_GROUPS.get(group, group)
    return group if group in FOCUS_GROUPS else default


def load_focus_settings(session: Session) -> dict:
    setting = session.get(AppSetting, FOCUS_AREA_SETTINGS_KEY)
    return (setting.value or {}) if setting else {}


def save_focus_settings(session: Session, value: dict) -> None:
    setting = session.get(AppSetting, FOCUS_AREA_SETTINGS_KEY) or AppSetting(key=FOCUS_AREA_SETTINGS_KEY)
    setting.value = value
    setting.updated_at = datetime.utcnow()
    session.add(setting)


def default_focus_metadata(topic: Topic) -> dict:
    name_key = normalized_name(topic.name)
    for row in DEFAULT_FOCUS_AREAS:
        if normalized_name(row["name"]) == name_key:
            return {"group": row["group"], "self_rated_weakness": row["weakness"]}
    if name_key in FOCUS_ALIASES:
        alias = FOCUS_ALIASES[name_key]
        return {"group": alias["group"], "self_rated_weakness": alias["weakness"]}
    category = topic.category.value if hasattr(topic.category, "value") else str(topic.category)
    group = "focus" if category in {"professional", "language", "health"} else "exploration"
    return {"group": group, "self_rated_weakness": 3}


def focus_metadata_for_topic(settings: dict, topic: Topic) -> dict:
    by_id = settings.get(str(topic.id), {}) if topic.id is not None else {}
    by_name = settings.get(normalized_name(topic.name), {})
    defaults = default_focus_metadata(topic)
    group = normalize_focus_group(by_id.get("group", by_name.get("group", defaults["group"])), defaults["group"])
    weakness = by_id.get(
        "self_rated_weakness",
        by_name.get("self_rated_weakness", defaults["self_rated_weakness"]),
    )
    return {"group": group, "self_rated_weakness": clamp_points(weakness)}


def ensure_default_focus_topics(session: Session) -> list[Topic]:
    topics = session.exec(select(Topic)).all()
    existing = {normalized_name(topic.name): topic for topic in topics}
    changed = False
    for row in DEFAULT_FOCUS_AREAS:
        key = normalized_name(row["name"])
        if key in existing:
            continue
        topic = Topic(
            name=row["name"],
            category=row["category"],
            priority_weight=row["priority"],
            active=True,
        )
        session.add(topic)
        session.flush()
        existing[key] = topic
        changed = True
    if changed:
        session.commit()
    return session.exec(select(Topic)).all()


def quiz_weakness_for_topic(session: Session, topic_id: int | None) -> int | None:
    if topic_id is None:
        return None
    question_ids = session.exec(select(Question.id).where(Question.topic_id == topic_id, Question.active == True)).all()
    if not question_ids:
        return None
    states = session.exec(select(CardState).where(CardState.question_id.in_(question_ids))).all()
    if not states:
        return None
    avg_accuracy = sum(state.recent_accuracy for state in states) / len(states)
    return clamp_points(round(1 + (1 - avg_accuracy) * 4))


def last_touched_at(session: Session, topic_id: int | None) -> datetime | None:
    if topic_id is None:
        return None
    task = session.exec(
        select(Task)
        .where(Task.topic_id == topic_id, Task.status == TaskStatus.done)
        .order_by(Task.completed_at.desc())
    ).first()
    task_touched = task.completed_at if task else None

    question_ids = session.exec(select(Question.id).where(Question.topic_id == topic_id)).all()
    review_touched = None
    if question_ids:
        review = session.exec(
            select(Review).where(Review.question_id.in_(question_ids)).order_by(Review.reviewed_at.desc())
        ).first()
        review_touched = review.reviewed_at if review else None

    candidates = [value for value in [task_touched, review_touched] if value is not None]
    return max(candidates) if candidates else None


def days_since(value: datetime | None, today: date) -> int | None:
    if value is None:
        return None
    return max(0, (today - value.date()).days)


def momentum_for_days(days: int | None) -> str:
    if days is None:
        return "new"
    if days <= 2:
        return "good"
    if days <= 6:
        return "medium"
    return "low"


def staleness_score(days: int | None) -> int:
    if days is None:
        return 3
    if days >= 10:
        return 3
    if days >= 5:
        return 2
    if days >= 3:
        return 1
    return 0


def focus_area_rows(session: Session, today: date | None = None) -> list[dict]:
    today = today or date.today()
    topics = ensure_default_focus_topics(session)
    settings = load_focus_settings(session)
    rows = []
    for topic in topics:
        metadata = focus_metadata_for_topic(settings, topic)
        touched_at = last_touched_at(session, topic.id)
        touched_days = days_since(touched_at, today)
        quiz_weakness = quiz_weakness_for_topic(session, topic.id)
        self_weakness = metadata["self_rated_weakness"]
        combined = clamp_points(round((self_weakness + (quiz_weakness or self_weakness)) / 2))
        category = topic.category.value if hasattr(topic.category, "value") else str(topic.category)
        rows.append(
            {
                "topic_id": topic.id,
                "name": topic.name,
                "category": category,
                "group": metadata["group"],
                "priority": clamp_points(topic.priority_weight),
                "self_rated_weakness": self_weakness,
                "quiz_weakness": quiz_weakness,
                "combined_weakness": combined,
                "last_touched": touched_at.isoformat() if touched_at else None,
                "days_since_touched": touched_days,
                "momentum": momentum_for_days(touched_days),
                "needs_attention": touched_days is None or touched_days >= 7 or combined >= 4,
                "active": topic.active,
            }
        )
    return sorted(
        rows,
        key=lambda row: (
            FOCUS_GROUPS.index(row["group"]) if row["group"] in FOCUS_GROUPS else 99,
            -row["priority"],
            row["name"].lower(),
        ),
    )


def update_focus_area(session: Session, topic_id: int, patch: dict) -> dict:
    topic = session.get(Topic, topic_id)
    if not topic:
        raise ValueError("Focus Area not found")

    settings = load_focus_settings(session)
    metadata = focus_metadata_for_topic(settings, topic)
    next_metadata = dict(metadata)

    if "name" in patch and str(patch["name"]).strip():
        topic.name = str(patch["name"]).strip()
    if "priority" in patch:
        topic.priority_weight = clamp_points(patch["priority"])
    if "active" in patch:
        topic.active = bool(patch["active"])
    if "group" in patch:
        next_metadata["group"] = normalize_focus_group(patch["group"], metadata["group"])
    if "self_rated_weakness" in patch:
        next_metadata["self_rated_weakness"] = clamp_points(patch["self_rated_weakness"])

    settings[str(topic.id)] = next_metadata
    save_focus_settings(session, settings)
    session.add(topic)
    session.commit()
    session.refresh(topic)
    return next(row for row in focus_area_rows(session) if row["topic_id"] == topic.id)


def delete_focus_area(session: Session, topic_id: int) -> dict:
    topic = session.get(Topic, topic_id)
    if not topic:
        raise ValueError("Focus Area not found")

    source_ids = set(session.exec(select(Source.id).where(Source.topic_id == topic_id)).all())
    fact_ids = set(session.exec(select(AtomicFact.id).where(AtomicFact.topic_id == topic_id)).all())
    if source_ids:
        fact_ids.update(session.exec(select(AtomicFact.id).where(AtomicFact.source_id.in_(source_ids))).all())
    question_ids = set(session.exec(select(Question.id).where(Question.topic_id == topic_id)).all())
    if fact_ids:
        question_ids.update(session.exec(select(Question.id).where(Question.fact_id.in_(fact_ids))).all())

    def delete_rows(model, *conditions) -> None:
        statement = select(model)
        for condition in conditions:
            statement = statement.where(condition)
        for row in session.exec(statement).all():
            session.delete(row)

    if question_ids:
        delete_rows(Review, Review.question_id.in_(question_ids))
        delete_rows(CardState, CardState.question_id.in_(question_ids))
        delete_rows(Question, Question.id.in_(question_ids))
    if fact_ids:
        delete_rows(AtomicFact, AtomicFact.id.in_(fact_ids))
    if source_ids:
        delete_rows(Source, Source.id.in_(source_ids))
    delete_rows(WeeklyTarget, WeeklyTarget.topic_id == topic_id)
    delete_rows(Task, Task.topic_id == topic_id)

    settings = load_focus_settings(session)
    settings.pop(str(topic.id), None)
    settings.pop(normalized_name(topic.name), None)
    save_focus_settings(session, settings)

    session.delete(topic)
    session.commit()
    return {"ok": True}


def get_startup_deadline(session: Session) -> dict:
    setting = session.get(AppSetting, STARTUP_DEADLINE_SETTING_KEY)
    value = setting.value if setting else {}
    return {
        "active": bool(value.get("active", False)),
        "deliverable": str(value.get("deliverable") or ""),
        "due_date": value.get("due_date") or None,
    }


def update_startup_deadline(session: Session, payload: dict) -> dict:
    due_date = payload.get("due_date") or None
    if due_date:
        datetime.strptime(str(due_date), "%Y-%m-%d")
    setting = session.get(AppSetting, STARTUP_DEADLINE_SETTING_KEY) or AppSetting(
        key=STARTUP_DEADLINE_SETTING_KEY
    )
    setting.value = {
        "active": bool(payload.get("active", False)),
        "deliverable": str(payload.get("deliverable") or "").strip(),
        "due_date": due_date,
    }
    setting.updated_at = datetime.utcnow()
    session.add(setting)
    session.commit()
    return get_startup_deadline(session)

