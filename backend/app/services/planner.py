from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlmodel import Session, select

from app.models import (
    AdminItem,
    CalendarEvent,
    CardState,
    DailyCheckIn,
    DailyPlan,
    Question,
    Task,
    TaskStatus,
    Topic,
)
from app.services.focus_areas import (
    focus_area_rows,
    get_startup_deadline,
    staleness_score,
)


QUIZ_MIXES = {
    "rough": {
        "count": 5,
        "topics": {"Chinese": 3, "DDIA": 1, "weakest": 1},
        "label": "5 questions - rough day, Chinese-biased",
    },
    "normal": {
        "count": 10,
        "topics": {"Chinese": 5, "DDIA": 2, "ML / LLMs": 1, "LeetCode": 1, "weakest": 1},
        "label": "10 questions - normal day, Chinese-biased",
    },
    "high": {
        "count": 20,
        "topics": {
            "Chinese": 10,
            "DDIA": 4,
            "ML / LLMs": 2,
            "LeetCode": 1,
            "Hindi": 1,
            "Spanish": 1,
            "weakest": 1,
        },
        "label": "20 questions - high-capacity day",
    },
}

LOAD_WEIGHTS = {
    "morning_study": 2,
    "work": 2,
    "training": 2,
    "social": 2,
    "admin": 1,
    "language_class": 2,
    "meal_prep": 2,
    "quiz": 1,
}

LANGUAGE_NAMES = ("chinese", "hindi", "spanish")
MORNING_STUDY_ELIGIBLE = {
    "ddia",
    "leetcode",
    "ml / llms",
    "chinese",
    "hindi",
    "spanish",
    "useful/boring reading",
    "meditation study",
    "meditation",
    "computational psychiatry / health-tech",
}
HEAVY_MORNING_TOPICS = {"ddia", "leetcode", "ml / llms", "startup"}


def classify_day(events: list[CalendarEvent]) -> str:
    titles = " ".join(e.title.lower() for e in events)
    if "bjj" in titles and any(e.start_at.hour >= 20 for e in events if "bjj" in e.title.lower()):
        return "late_bjj_day"
    if "social" in titles or "friends" in titles:
        return "social_day"
    if "office" in titles or "work" in titles:
        return "office_day"
    if "bjj" in titles or "lifting" in titles or "train" in titles:
        return "training_day"
    return "open_day"


def score_topic(session: Session, topic: Topic, on_date: date, day_type: str, has_bjj: bool = False) -> float:
    week_start = on_date - timedelta(days=on_date.weekday())
    done = session.exec(
        select(Task).where(
            Task.topic_id == topic.id,
            Task.status == TaskStatus.done,
            Task.scheduled_date >= week_start,
        )
    ).all()
    deficits = 1 if len(done) == 0 else 0
    last_done = session.exec(
        select(Task).where(Task.topic_id == topic.id, Task.status == TaskStatus.done).order_by(Task.completed_at.desc())
    ).first()
    stale = 2 if (not last_done or (datetime.utcnow() - (last_done.completed_at or datetime.utcnow())).days > 5) else 0
    questions = session.exec(select(Question.id).where(Question.topic_id == topic.id)).all()
    weakness = 0
    if questions:
        cards = session.exec(select(CardState).where(CardState.question_id.in_(questions))).all()
        if cards:
            avg = sum(c.recent_accuracy for c in cards) / len(cards)
            weakness = 2 if avg < 0.6 else 0
    missed = session.exec(
        select(Task).where(
            Task.topic_id == topic.id,
            Task.status == TaskStatus.missed,
            Task.created_at >= datetime.utcnow() - timedelta(days=7),
        )
    ).all()
    missed_s = 1 if missed else 0
    category = topic.category.value if hasattr(topic.category, "value") else topic.category
    energy_penalty = 1 if day_type == "late_bjj_day" and category == "professional" else 0
    score = topic.priority_weight + deficits + stale + weakness + missed_s - energy_penalty
    name = topic.name.lower()
    is_weekend = on_date.weekday() >= 5
    if name == "ddia":
        score += 3 if is_weekend else -5
    if name == "leetcode":
        score += -8 if has_bjj else 2
    if name == "meal prep" and on_date.weekday() == 6:
        score += 4
    if name in {"reading", "fun reading"} and is_weekend:
        score += 1
    return score


def focus_payload(topic: Topic, score: float, on_date: date, has_bjj: bool) -> dict:
    name = topic.name
    suggestion = None
    minutes = 45
    category = topic.category.value if hasattr(topic.category, "value") else topic.category
    if name.lower() == "ddia":
        minutes = 30
        suggestion = "30 min DDIA reading block; weekends only unless you choose otherwise"
    elif name.lower() == "leetcode":
        suggestion = "1 LeetCode problem; scheduled for non-BJJ days"
    elif name.lower() in {"reading", "fun reading", "useful/boring reading"}:
        minutes = 30
        suggestion = "Light reading bucket"
    elif name.lower() == "meal prep":
        minutes = 60
        suggestion = "Sunday meal prep block"
    elif category == "professional":
        suggestion = "Pick one concrete work task and finish the smallest useful slice"
    return {"topic": name, "score": score, "minutes": minutes, "suggestion": suggestion}


def category_value(topic: Topic | None) -> str:
    if not topic:
        return ""
    return topic.category.value if hasattr(topic.category, "value") else str(topic.category)


def task_is_open_for_date(task: Task, on_date: date) -> bool:
    if task.description == "morning_study":
        return task.status == TaskStatus.planned and task.scheduled_date == on_date
    if task.status == TaskStatus.planned:
        return task.scheduled_date is None or task.scheduled_date <= on_date
    if task.status == TaskStatus.missed:
        return task.scheduled_date is None or task.scheduled_date <= on_date
    return False


def task_bucket(task: Task, topics_by_id: dict[int, Topic]) -> str:
    if task.description == "morning_study":
        return "morning_study"
    topic = topics_by_id.get(task.topic_id) if task.topic_id else None
    category = category_value(topic)
    if task.description == "admin_task" or category == "admin":
        return "admin"
    if category == "training":
        return "training"
    if task.description == "work_task" or category == "professional" or not task.topic_id:
        return "work"
    return category or "other"


def task_sort_key(task: Task):
    return (task.sort_order or 0, task.created_at or datetime.min, task.id or 0)


def admin_sort_key(task: Task):
    return (-(task.priority_points or 3), task.sort_order or 0, task.created_at or datetime.min, task.id or 0)


def task_command_item(task: Task, kind: str, detail: str) -> dict:
    return {
        "id": f"{kind}-{task.id}",
        "kind": kind,
        "title": task.title,
        "detail": detail,
        "task_id": task.id,
    }


def carried_task_detail(task: Task, on_date: date, base: str) -> str:
    if task.status == TaskStatus.missed:
        return f"{base} - incomplete from earlier"
    if task.scheduled_date and task.scheduled_date < on_date:
        return f"{base} - carried over"
    return base


def format_event_time(value: datetime) -> str:
    return value.strftime("%I:%M %p").lstrip("0")


def event_command_item(event: CalendarEvent, kind: str) -> dict:
    return {
        "id": f"{kind}-{event.id}",
        "kind": kind,
        "title": event.title,
        "detail": format_event_time(event.start_at) if hasattr(event.start_at, "strftime") else "",
    }


def language_study_event(events: list[CalendarEvent]) -> CalendarEvent | None:
    for event in events:
        title = event.title.lower()
        if any(language in title for language in LANGUAGE_NAMES):
            return event
    return None


def morning_reason(row: dict, startup_deadline: dict) -> str:
    name = row["name"]
    if name.lower() == "startup" and startup_deadline.get("active"):
        deliverable = startup_deadline.get("deliverable") or "active deliverable"
        return f"Startup deadline active: {deliverable}"
    days = row.get("days_since_touched")
    if days is None:
        return "No recent touch logged"
    if days >= 7:
        return f"Stale for {days} days"
    if row.get("combined_weakness", 3) >= 4:
        return f"Weakness {row['combined_weakness']}/5"
    return "High priority morning momentum"


def staleness_label(days: int | None) -> str:
    if days is None:
        return "Staleness: no touch logged"
    if days >= 10:
        return f"Staleness: high ({days} days)"
    if days >= 5:
        return f"Staleness: medium ({days} days)"
    if days >= 3:
        return f"Staleness: low ({days} days)"
    if days == 0:
        return "Staleness: fresh (today)"
    if days == 1:
        return "Staleness: fresh (yesterday)"
    return f"Staleness: fresh ({days} days)"


def morning_study_score(row: dict, startup_deadline: dict, bad_sleep: bool) -> int:
    name_key = row["name"].lower()
    penalty = 2 if bad_sleep and name_key in HEAVY_MORNING_TOPICS else 0
    deadline_bonus = 4 if name_key == "startup" and startup_deadline.get("active") else 0
    return (
        row["priority"]
        + staleness_score(row.get("days_since_touched"))
        + row["combined_weakness"]
        + deadline_bonus
        - penalty
    )


def morning_study_candidates(
    session: Session,
    on_date: date,
    bad_sleep: bool,
    order: str = "score",
) -> list[dict]:
    rows = focus_area_rows(session, on_date)
    startup_deadline = get_startup_deadline(session)
    candidates = []
    for row in rows:
        name_key = row["name"].lower()
        if name_key == "startup" and not startup_deadline.get("active"):
            continue
        if name_key not in MORNING_STUDY_ELIGIBLE and name_key != "startup":
            continue
        if not row["active"]:
            continue
        candidates.append(
            {
                **row,
                "score": morning_study_score(row, startup_deadline, bad_sleep),
                "reason": morning_reason(row, startup_deadline),
                "staleness": staleness_label(row.get("days_since_touched")),
            }
        )

    if order == "staleness":
        candidates.sort(
            key=lambda row: (
                9999 if row.get("days_since_touched") is None else row.get("days_since_touched"),
                row["combined_weakness"],
                row["priority"],
                row["name"].lower(),
            ),
            reverse=True,
        )
    else:
        candidates.sort(
            key=lambda row: (row["score"], row["priority"], row["name"].lower()),
            reverse=True,
        )
    return candidates


def select_morning_study_area(
    session: Session,
    on_date: date,
    bad_sleep: bool,
    preferred_topic: str | None = None,
    excluded_topics: set[str] | None = None,
    force_preferred: bool = False,
) -> dict | None:
    startup_deadline = get_startup_deadline(session)
    preferred_key = (preferred_topic or "").strip().lower()
    excluded_topics = excluded_topics or set()
    if not force_preferred and startup_deadline.get("active") and preferred_key != "startup":
        preferred_key = ""
    if preferred_key:
        for row in focus_area_rows(session, on_date):
            name_key = row["name"].lower()
            if name_key in excluded_topics:
                continue
            if name_key != preferred_key or not row["active"]:
                continue
            if name_key == "startup" and not startup_deadline.get("active"):
                continue
            if name_key in MORNING_STUDY_ELIGIBLE or name_key == "startup":
                return {
                    **row,
                    "reason": "Today's main study focus",
                    "score": morning_study_score(row, startup_deadline, bad_sleep),
                    "staleness": staleness_label(row.get("days_since_touched")),
                }

    candidates = [
        row
        for row in morning_study_candidates(session, on_date, bad_sleep)
        if row["name"].lower() not in excluded_topics
    ]
    if not candidates:
        return None
    return candidates[0]


def morning_study_item(
    session: Session,
    on_date: date,
    checkin: DailyCheckIn | None,
    events: list[CalendarEvent],
    preferred_topic: str | None = None,
    excluded_topics: set[str] | None = None,
    force_preferred: bool = False,
) -> dict:
    class_event = language_study_event(events)
    if class_event:
        title = class_event.title
        language = next((name.title() for name in LANGUAGE_NAMES if name in title.lower()), "Language")
        return {
            "id": "morning-study",
            "kind": "morning-study",
            "title": "Morning Study",
            "detail": f"{language} class satisfies the study anchor",
            "morning_study": {
                "topic": language,
                "duration_minutes": 0,
                "routine": "Wake up, brush teeth, make bed, make tea, then study.",
                "reason": "Scheduled language class today.",
                "satisfied_by_event_id": class_event.id,
            },
        }

    bad_sleep = bool(checkin and checkin.sleep_quality.value == "bad")
    selected = select_morning_study_area(
        session,
        on_date,
        bad_sleep,
        preferred_topic,
        excluded_topics,
        force_preferred,
    ) or {
        "topic_id": None,
        "name": "Chinese",
        "reason": "Default light study anchor",
        "staleness": "Staleness: no touch logged",
        "days_since_touched": None,
    }
    staleness = selected.get("staleness") or staleness_label(selected.get("days_since_touched"))
    duration = 15 if bad_sleep else 35
    title = "Morning Study - Light Review" if bad_sleep else "Morning Study"
    return {
        "id": "morning-study",
        "kind": "morning-study",
        "title": title,
        "detail": f"{selected['name']} - {duration} min - {staleness}",
        "morning_study": {
            "topic_id": selected.get("topic_id"),
            "topic": selected["name"],
            "duration_minutes": duration,
            "routine": "Wake up, brush teeth, make bed, make tea, then study.",
            "reason": selected["reason"],
            "staleness": staleness,
            "days_since_touched": selected.get("days_since_touched"),
        },
        "morning_study_action": True,
    }


def latest_plan_for_date(session: Session, on_date: date) -> DailyPlan | None:
    return session.exec(
        select(DailyPlan)
        .where(DailyPlan.date == on_date)
        .order_by(DailyPlan.generated_at.desc())
    ).first()


def switch_morning_study_topic(session: Session, on_date: date) -> dict:
    plan = latest_plan_for_date(session, on_date)
    if not plan:
        raise ValueError("No generated plan exists for this date.")

    quiz_payload = dict(plan.quiz or {})
    command_items = list(quiz_payload.get("command_items") or [])
    morning_index = next(
        (index for index, item in enumerate(command_items) if item.get("kind") == "morning-study"),
        None,
    )
    if morning_index is None:
        raise ValueError("This plan has no Morning Study item to switch.")

    current_item = command_items[morning_index]
    current_study = current_item.get("morning_study") or {}
    if current_study.get("satisfied_by_event_id"):
        return {
            "plan": plan,
            "message": "Morning Study is already satisfied by a scheduled language class.",
        }

    current_topic = str(current_study.get("topic") or "").strip()
    current_key = current_topic.lower()
    checkin = session.exec(
        select(DailyCheckIn).where(DailyCheckIn.date == on_date).order_by(DailyCheckIn.id.desc())
    ).first()
    events = session.exec(
        select(CalendarEvent).where(
            CalendarEvent.start_at >= datetime.combine(on_date, datetime.min.time()),
            CalendarEvent.start_at < datetime.combine(on_date + timedelta(days=1), datetime.min.time()),
        )
    ).all()
    if language_study_event(events):
        return {
            "plan": plan,
            "message": "A scheduled language class is satisfying Morning Study today.",
        }

    bad_sleep = bool(checkin and checkin.sleep_quality.value == "bad")
    candidates = morning_study_candidates(session, on_date, bad_sleep, order="staleness")
    next_area = None
    if len(candidates) > 1:
        current_index = next(
            (index for index, row in enumerate(candidates) if row["name"].lower() == current_key),
            -1,
        )
        next_area = candidates[(current_index + 1) % len(candidates)] if current_index >= 0 else candidates[0]
    if not next_area:
        return {
            "plan": plan,
            "message": "No alternate Morning Study topic is available.",
        }

    next_item = morning_study_item(
        session,
        on_date,
        checkin,
        events,
        preferred_topic=next_area["name"],
        force_preferred=True,
    )
    command_items[morning_index] = next_item
    quiz_payload["command_items"] = command_items
    plan.quiz = quiz_payload
    session.add(plan)
    session.commit()
    session.refresh(plan)
    return {
        "plan": plan,
        "message": f"Switched to {next_area['name']} - {next_area['staleness']}.",
    }


def collect_command_context(
    session: Session,
    on_date: date,
    events: list[CalendarEvent],
    topics: list[Topic],
) -> dict:
    topics_by_id = {topic.id: topic for topic in topics if topic.id is not None}
    tasks = session.exec(select(Task)).all()
    open_tasks = [task for task in tasks if task_is_open_for_date(task, on_date)]
    work_tasks = sorted(
        [task for task in open_tasks if task_bucket(task, topics_by_id) == "work"],
        key=task_sort_key,
    )
    admin_tasks = sorted(
        [task for task in open_tasks if task_bucket(task, topics_by_id) == "admin"],
        key=admin_sort_key,
    )
    training_events = [
        event
        for event in events
        if "training" in (event.tags or [])
        or any(word in event.title.lower() for word in ["bjj", "lifting", "train"])
    ]
    language_events = [event for event in events if language_study_event([event])]
    social_events = [
        event
        for event in events
        if "social" in (event.tags or [])
        or any(word in event.title.lower() for word in ["social", "friends", "dinner", "party", "hangout", "date"])
    ]
    return {
        "work_tasks": work_tasks,
        "admin_tasks": admin_tasks,
        "training_events": training_events,
        "language_events": language_events,
        "social_events": social_events,
    }


def weighted_load(context: dict, morning_item: dict) -> int:
    load = LOAD_WEIGHTS["quiz"]
    if morning_item and not morning_item.get("morning_study", {}).get("satisfied_by_event_id"):
        load += LOAD_WEIGHTS["morning_study"]
    load += len(context["work_tasks"]) * LOAD_WEIGHTS["work"]
    load += len(context["training_events"]) * LOAD_WEIGHTS["training"]
    load += len(context["social_events"]) * LOAD_WEIGHTS["social"]
    load += len(context["language_events"]) * LOAD_WEIGHTS["language_class"]
    for task in context["admin_tasks"]:
        if "meal prep" in task.title.lower():
            load += LOAD_WEIGHTS["meal_prep"]
        else:
            load += LOAD_WEIGHTS["admin"]
    return load


def quiz_plan_for_capacity(capacity: str) -> dict:
    mix = QUIZ_MIXES[capacity]
    return {"capacity": capacity, "count": mix["count"], "topics": mix["topics"], "label": mix["label"]}


def determine_quiz_capacity(
    day_type: str,
    checkin: DailyCheckIn | None,
    load: int,
    on_date: date,
) -> str:
    sleep = checkin.sleep_quality.value if checkin else "meh"
    overloaded = load >= 8
    if sleep == "bad" or day_type == "late_bjj_day" or overloaded:
        return "rough"
    if on_date.weekday() >= 5 and day_type in {"open_day", "training_day"} and sleep in {"meh", "good"} and load <= 7:
        return "high"
    return "normal"


def build_command_items(
    plan_main: dict,
    events: list[CalendarEvent],
    topics: list[Topic],
    context: dict,
    morning_item: dict,
    quiz_detail: str,
    on_date: date,
) -> list[dict]:
    work_tasks = context["work_tasks"]
    admin_tasks = context["admin_tasks"]
    training_events = context["training_events"]
    language_events = context["language_events"]
    social_events = context["social_events"]

    main_topic_name = str((plan_main or {}).get("topic") or "").lower()
    morning_topic_name = str((morning_item.get("morning_study") or {}).get("topic") or "").lower()
    work_covers_focus = any(task.title.lower() == main_topic_name for task in work_tasks)
    main_topic = next((topic for topic in topics if topic.name.lower() == main_topic_name), None)
    main_category = category_value(main_topic)
    focus_is_standalone = bool(
        main_topic_name
        and main_topic_name != morning_topic_name
        and not work_covers_focus
        and main_category not in {"admin", "training", "health", "social"}
    )

    items: list[dict] = [morning_item]
    items.extend(
        task_command_item(task, "work", carried_task_detail(task, on_date, "Work"))
        for task in work_tasks
    )
    if focus_is_standalone:
        items.append(
            {
                "id": "focus",
                "kind": "focus",
                "title": plan_main.get("topic"),
                "detail": plan_main.get("suggestion") or f"{plan_main.get('minutes') or 30} min",
                "focus_action": True,
            }
        )
    items.append({"id": "quiz", "kind": "quiz", "title": "Daily quiz", "detail": quiz_detail})
    items.extend(event_command_item(event, "study") for event in language_events)
    items.extend(
        task_command_item(task, "admin", carried_task_detail(task, on_date, "Admin"))
        for task in admin_tasks
    )
    items.extend(event_command_item(event, "training") for event in training_events)
    items.extend(event_command_item(event, "social") for event in social_events)
    return items


def generate_plan(session: Session, on_date: date):
    events = session.exec(
        select(CalendarEvent).where(
            CalendarEvent.start_at >= datetime.combine(on_date, datetime.min.time()),
            CalendarEvent.start_at < datetime.combine(on_date + timedelta(days=1), datetime.min.time()),
        )
    ).all()
    day_type = classify_day(events)
    has_bjj = any("bjj" in e.title.lower() for e in events)
    checkin = session.exec(
        select(DailyCheckIn).where(DailyCheckIn.date == on_date).order_by(DailyCheckIn.id.desc())
    ).first()
    topics = session.exec(select(Topic).where(Topic.active == True)).all()
    ranked = sorted(
        [(t, score_topic(session, t, on_date, day_type, has_bjj)) for t in topics],
        key=lambda x: x[1],
        reverse=True,
    )
    main = focus_payload(ranked[0][0], ranked[0][1], on_date, has_bjj) if ranked else {}
    secondary = focus_payload(ranked[1][0], ranked[1][1], on_date, has_bjj) if len(ranked) > 1 else None
    morning = morning_study_item(session, on_date, checkin, events, main.get("topic"))
    context = collect_command_context(session, on_date, events, topics)
    load = weighted_load(context, morning)
    capacity = determine_quiz_capacity(day_type, checkin, load, on_date)
    quiz_plan = quiz_plan_for_capacity(capacity)
    if (checkin and checkin.sleep_quality.value == "bad") or load >= 8:
        secondary = None

    avoid = ["High cognitive tasks after BJJ"] if day_type == "late_bjj_day" else []
    if has_bjj:
        avoid.append("LeetCode unless it is a tiny warm-up")
    if on_date.weekday() < 5:
        avoid.append("DDIA reading block; keep it for Saturday/Sunday")

    admin_items = session.exec(select(AdminItem).where(AdminItem.active == True).order_by(AdminItem.created_at.desc())).all()
    admin_options = [item.title for item in admin_items[:5]]
    sunday_meal_prep = on_date.weekday() == 6 and any(t.name.lower() == "meal prep" for t in topics)
    if sunday_meal_prep and "Meal prep" not in admin_options:
        admin_options = ["Meal prep", *admin_options]
    training_hint = (
        "Training marked today; keep the post-training plan light"
        if day_type in {"late_bjj_day", "training_day"}
        else "No training logged yet; add BJJ/lifting if it is happening"
    )
    admin_hint = "Sunday: meal prep is the default admin task" if sunday_meal_prep else "Minimum viable day: 1 essential admin task"
    if admin_options:
        admin_hint = f"{admin_hint} from your list"
    command_items = build_command_items(main, events, topics, context, morning, quiz_plan["label"], on_date)
    plan = DailyPlan(
        date=on_date,
        day_type=day_type,
        main_focus=main,
        secondary_focus=secondary,
        training={"hint": training_hint},
        admin={"hint": admin_hint, "options": admin_options},
        quiz={**quiz_plan, "weighted_load": load, "command_items": command_items},
        avoid=avoid,
    )
    session.add(plan)
    session.commit()
    session.refresh(plan)
    return plan
