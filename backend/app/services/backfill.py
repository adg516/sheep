from __future__ import annotations

from datetime import date, datetime, time

from sqlmodel import Session, select

from app.models import EnergyCost, Task, TaskStatus, Topic


def normalize_activity(value: str | None) -> str:
    return " ".join((value or "Other").strip().split()) or "Other"


def backfill_marker(activity_type: str, notes: str | None) -> str:
    notes_part = " ".join((notes or "").strip().split())
    return f"source=backfill;activity_type={normalize_activity(activity_type)};notes={notes_part}"


def backfill_title(topic: Topic | None, activity_type: str) -> str:
    activity = normalize_activity(activity_type)
    if topic and activity.lower() in topic.name.lower():
        return f"{topic.name} completed"
    if topic:
        return f"{activity} - {topic.name}"
    return activity


def completion_time(on_date: date) -> datetime:
    return datetime.combine(on_date, time(hour=12))


def find_matching_open_task(
    session: Session,
    *,
    on_date: date,
    topic_id: int | None,
    activity_type: str,
) -> Task | None:
    activity_key = normalize_activity(activity_type).lower()
    candidates = session.exec(
        select(Task).where(
            Task.scheduled_date == on_date,
            Task.status.in_([TaskStatus.planned, TaskStatus.missed]),
        )
    ).all()
    for task in candidates:
        if topic_id is not None and task.topic_id != topic_id:
            continue
        title_key = task.title.lower()
        description_key = (task.description or "").lower()
        if activity_key in title_key or activity_key in description_key:
            return task
        if activity_key == "morning study" and description_key == "morning_study":
            return task
        if topic_id is not None:
            return task
    return None


def record_backfill_completion(
    session: Session,
    *,
    on_date: date,
    topic_id: int | None,
    activity_type: str,
    duration_minutes: int | None = None,
    notes: str | None = None,
) -> dict:
    topic = session.get(Topic, topic_id) if topic_id is not None else None
    marker = backfill_marker(activity_type, notes)
    duration = max(1, min(480, int(duration_minutes or 35)))

    existing_done = session.exec(
        select(Task).where(
            Task.scheduled_date == on_date,
            Task.topic_id == topic_id,
            Task.status == TaskStatus.done,
            Task.description == marker,
            Task.duration_minutes == duration,
        )
    ).first()
    if existing_done:
        return {"task": existing_done, "created": False, "updated_existing": False}

    task = find_matching_open_task(
        session,
        on_date=on_date,
        topic_id=topic_id,
        activity_type=activity_type,
    )
    updated_existing = bool(task)
    if task is None:
        task = Task(
            title=backfill_title(topic, activity_type),
            topic_id=topic_id,
            energy_cost=EnergyCost.medium,
            scheduled_date=on_date,
        )

    task.status = TaskStatus.done
    task.completed_at = completion_time(on_date)
    task.duration_minutes = duration
    task.description = marker
    session.add(task)
    session.commit()
    session.refresh(task)
    return {"task": task, "created": not updated_existing, "updated_existing": updated_existing}
