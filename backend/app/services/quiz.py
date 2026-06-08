from datetime import datetime, timedelta, date
import hashlib
from sqlmodel import Session, select
from app.models import AppSetting, CardState, Question, Topic, DailyPlan, Review, Grade, QuestionType


DDIA_CHAPTER_SETTING_KEY = "ddia_chapters"
DEFAULT_TOPIC_TARGETS = {"Chinese": 5, "DDIA": 2, "ML / LLMs": 1, "LeetCode": 1, "weakest": 1}
EXCLUDE_FREE_TEXT_FROM_DAILY_QUIZ = True
TRUE_FALSE_CHOICES = [{"label": "True", "text": "True"}, {"label": "False", "text": "False"}]
TRUE_VALUES = {"true", "t", "yes", "y", "correct"}
FALSE_VALUES = {"false", "f", "no", "n", "incorrect"}


def is_bjj_topic(topic: Topic | None) -> bool:
    return bool(topic and topic.name.lower() in {"bjj", "jiu jitsu", "jiu-jitsu", "brazilian jiu jitsu"})

def selected_ddia_chapters(session: Session) -> set[int]:
    setting = session.get(AppSetting, DDIA_CHAPTER_SETTING_KEY)
    chapters = (setting.value or {}).get("chapters") if setting else []
    return {int(chapter) for chapter in chapters if str(chapter).isdigit()}

def ddia_question_allowed(q: Question, topic: Topic | None, chapters: set[int]) -> bool:
    if not chapters or not topic or topic.name.lower()!="ddia":
        return True
    raw_chapter=(q.metadata_json or {}).get("chapter")
    try:
        return int(raw_chapter) in chapters
    except (TypeError, ValueError):
        return False

def topic_key(topic: Topic | None) -> str:
    return topic.name.strip().lower() if topic else "unknown"

def target_matches_topic(target: str, topic: Topic | None) -> bool:
    key=topic_key(topic)
    target_key=target.strip().lower()
    if target_key=="chinese":
        return key in {"chinese", "chinese notes", "mandarin", "mandarin chinese"}
    if target_key=="ml / llms":
        return key in {"ml / llms", "ml", "machine learning", "deep learning", "llms", "modern llm concepts"}
    if target_key=="leetcode":
        return key in {"leetcode", "leetcode concepts"}
    return key==target_key

def _question_type_value(question: Question) -> str:
    value = question.question_type
    return value.value if hasattr(value, "value") else str(value or "")

def _answer_is_boolean_like(question: Question) -> bool:
    answer = str(question.correct_answer or "").strip().lower()
    return answer in TRUE_VALUES or answer in FALSE_VALUES

def _has_choice_options(question: Question) -> bool:
    return bool(question.choices) or bool(question.distractors)

def question_display_mode(question: Question) -> str:
    qtype = _question_type_value(question)
    if qtype == QuestionType.true_false.value:
        return "true_false"
    if _has_choice_options(question):
        return "multiple_choice"
    if _answer_is_boolean_like(question):
        return "true_false"
    if qtype == QuestionType.self_grade.value:
        return "reveal_only"
    return "reveal_only"

def quiz_render_choices(question: Question) -> list[dict[str, str]]:
    mode = question_display_mode(question)
    if mode == "true_false":
        return TRUE_FALSE_CHOICES
    if question.choices:
        return question.choices
    if question.distractors:
        return [
            {"label": chr(ord("A") + index), "text": text}
            for index, text in enumerate([question.correct_answer, *question.distractors])
        ]
    return []

def is_normal_quiz_eligible(question: Question) -> bool:
    if not EXCLUDE_FREE_TEXT_FROM_DAILY_QUIZ:
        return True
    return question_display_mode(question) in {"multiple_choice", "true_false"}

def answer_type_label(mode: str) -> str:
    return {
        "multiple_choice": "Multiple choice",
        "true_false": "True/False",
        "reveal_only": "Reveal-only",
    }.get(mode, "Reveal-only")

def serialize_quiz_question(question: Question) -> dict:
    mode = question_display_mode(question)
    data = question.model_dump(mode="json")
    data["display_mode"] = mode
    data["answer_type_label"] = answer_type_label(mode)
    data["render_choices"] = quiz_render_choices(question)
    return data

def stable_random_bonus(question_id: int | None, on_date: date) -> float:
    digest=hashlib.sha256(f"{on_date.isoformat()}:{question_id or 0}".encode("utf-8")).hexdigest()
    return (int(digest[:8], 16) / 0xFFFFFFFF) * 0.3

def select_today_questions(session:Session, on_date:date):
    questions=session.exec(select(Question).where(Question.active==True)).all()
    plan=session.exec(select(DailyPlan).where(DailyPlan.date==on_date).order_by(DailyPlan.generated_at.desc())).first()
    focus=plan.main_focus.get("topic") if plan else None
    plan_quiz=(plan.quiz or {}) if plan else {}
    count=int(plan_quiz.get("count") or sum(DEFAULT_TOPIC_TARGETS.values()))
    topic_targets=plan_quiz.get("topics") or DEFAULT_TOPIC_TARGETS
    ddia_chapters=selected_ddia_chapters(session)
    ranked=[]
    for q in questions:
        cs=session.exec(select(CardState).where(CardState.question_id==q.id)).first()
        topic=session.get(Topic,q.topic_id)
        if is_bjj_topic(topic):
            continue
        if not is_normal_quiz_eligible(q):
            continue
        if not ddia_question_allowed(q, topic, ddia_chapters):
            continue
        due=3 if not cs or not cs.next_due_at or cs.next_due_at.date()<=on_date else 0
        weak=(1-(cs.recent_accuracy if cs else 0.5))*2
        imp=(topic.priority_weight/5) if topic else 0
        bonus=1.5 if focus and topic and topic.name==focus else 0
        rand=stable_random_bonus(q.id, on_date)
        ranked.append((q,topic,due+weak+imp+bonus+rand))
    ranked.sort(key=lambda x:x[2], reverse=True)

    selected=[]
    selected_ids=set()

    def add_from(candidates, limit:int):
        for question, _topic, _score in candidates:
            if question.id in selected_ids:
                continue
            selected.append(question)
            selected_ids.add(question.id)
            if len(selected_ids) >= limit:
                return

    for target_topic, target_count in topic_targets.items():
        if target_topic.lower()=="weakest":
            add_from(ranked, min(count, len(selected)+int(target_count)))
            continue
        topic_questions=[row for row in ranked if target_matches_topic(target_topic, row[1])]
        add_from(topic_questions, min(count, len(selected)+int(target_count)))
        if len(selected)>=count:
            return selected[:count]

    if len(selected)<count:
        add_from(ranked, count)
    if selected:
        return selected[:count]

    topic_limit=max(2, count//2)
    selected=[]
    overflow=[]
    topic_counts={}
    for q,topic,_ in ranked:
        topic_name=topic.name if topic else "unknown"
        cap=count if focus and topic_name==focus else topic_limit
        if topic_counts.get(topic_name,0) < cap:
            selected.append(q)
            topic_counts[topic_name]=topic_counts.get(topic_name,0)+1
        else:
            overflow.append(q)
        if len(selected)==count:
            return selected
    return (selected+overflow)[:count]

def apply_review(session:Session, question_id:int, user_answer:str, grade:Grade, is_correct:bool, feedback:str|None=None):
    review=Review(question_id=question_id,user_answer=user_answer,grade=grade,is_correct=is_correct,feedback=feedback)
    cs=session.exec(select(CardState).where(CardState.question_id==question_id)).first() or CardState(question_id=question_id)
    days={Grade.again:1, Grade.hard:2, Grade.good:5, Grade.easy:12}[grade]
    cs.last_seen_at=datetime.utcnow(); cs.next_due_at=datetime.utcnow()+timedelta(days=days); cs.times_seen+=1; cs.times_correct += 1 if is_correct else 0
    cs.recent_accuracy=cs.times_correct/max(cs.times_seen,1)
    session.add(review); session.add(cs); session.commit(); return review,cs
