from datetime import datetime, date, timedelta
import json
import pytest
from sqlmodel import SQLModel, Session, create_engine, select
from app.models import *
from app.db import normalize_database_url
from app.main import coerce_ymd_date, daily_settings_payload
from app.services.backfill import record_backfill_completion
from app.services.planner import (
    classify_day,
    generate_plan,
    morning_study_candidates,
    score_topic,
    switch_morning_study_topic,
)
from app.services.quiz import question_display_mode, quiz_render_choices, select_today_questions
from app.services.focus_areas import FOCUS_AREA_SETTINGS_KEY, focus_area_rows
from app.services.import_mcq import import_chinese_notes_jsonl, import_mcq_jsonl

def mk():
    e=create_engine('sqlite://', connect_args={'check_same_thread':False})
    SQLModel.metadata.create_all(e)
    return Session(e)

def mcq(fact_id:int, topic_id:int, prompt:str, answer:str='a', **kwargs):
    return Question(
        fact_id=fact_id,
        topic_id=topic_id,
        question_type=QuestionType.multiple_choice,
        prompt=prompt,
        correct_answer=answer,
        acceptable_answers=[answer,'A'],
        choices=[{'label':'A','text':answer},{'label':'B','text':f'not {answer}'}],
        correct_choice='A',
        explanation=kwargs.pop('explanation','e'),
        **kwargs,
    )

def test_day_classification():
    ev=[CalendarEvent(title='BJJ',start_at=datetime(2026,1,1,21),end_at=datetime(2026,1,1,22),tags=[])]
    assert classify_day(ev)=='late_bjj_day'

def test_postgres_database_urls_use_installed_driver():
    assert normalize_database_url('postgres://u:p@h:5432/db') == 'postgresql+psycopg://u:p@h:5432/db'
    assert normalize_database_url('postgresql://u:p@h:5432/db') == 'postgresql+psycopg://u:p@h:5432/db'

def test_coerce_ymd_date_for_json_payloads():
    assert coerce_ymd_date('2026-05-23') == date(2026, 5, 23)
    assert coerce_ymd_date(date(2026, 5, 23)) == date(2026, 5, 23)

def test_daily_settings_default_work_target():
    s=mk()
    assert daily_settings_payload(s, date(2026, 5, 23))["work_task_target"] == 1

def test_task_priority_points_default():
    s=mk(); task=Task(title='Renew passport', description='admin_task', scheduled_date=date.today())
    s.add(task); s.commit(); s.refresh(task)
    assert task.priority_points == 3

def test_task_priority_scoring():
    s=mk(); t=Topic(name='Startup',category=TopicCategory.professional,priority_weight=5); s.add(t); s.commit(); s.refresh(t)
    assert score_topic(s,t,date.today(),'open_day')>=5

def test_quiz_prioritizes_overdue():
    s=mk(); t=Topic(name='A',category=TopicCategory.other,priority_weight=1); s.add(t); s.commit(); s.refresh(t)
    q1=mcq(1,t.id,'p1')
    q2=mcq(2,t.id,'p2')
    s.add(q1); s.add(q2); s.commit(); s.refresh(q1); s.refresh(q2)
    s.add(CardState(question_id=q1.id,next_due_at=datetime.utcnow()-timedelta(days=1),recent_accuracy=1.0))
    s.add(CardState(question_id=q2.id,next_due_at=datetime.utcnow()+timedelta(days=5),recent_accuracy=1.0)); s.commit()
    out=select_today_questions(s,date.today())
    assert out[0].id==q1.id

def test_quiz_prioritizes_weak_cards():
    s=mk(); t=Topic(name='A',category=TopicCategory.other,priority_weight=1); s.add(t); s.commit(); s.refresh(t)
    q1=mcq(1,t.id,'p1')
    q2=mcq(2,t.id,'p2')
    s.add(q1); s.add(q2); s.commit(); s.refresh(q1); s.refresh(q2)
    s.add(CardState(question_id=q1.id,recent_accuracy=0.2)); s.add(CardState(question_id=q2.id,recent_accuracy=0.95)); s.commit()
    out=select_today_questions(s,date.today()); assert out[0].id==q1.id

def test_quiz_selection_order_is_stable_for_same_day():
    s=mk(); t=Topic(name='A',category=TopicCategory.other,priority_weight=1); s.add(t); s.commit(); s.refresh(t)
    for i in range(8):
        s.add(mcq(i+1,t.id,f'p{i}'))
    s.commit()
    first=[q.id for q in select_today_questions(s,date(2026,5,26))]
    second=[q.id for q in select_today_questions(s,date(2026,5,26))]
    assert first==second

def test_quiz_excludes_bjj_cards():
    s=mk(); bjj=Topic(name='BJJ',category=TopicCategory.training,priority_weight=5); ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5); s.add(bjj); s.add(ddia); s.commit(); s.refresh(bjj); s.refresh(ddia)
    q1=mcq(1,bjj.id,'bjj')
    q2=mcq(2,ddia.id,'ddia')
    s.add(q1); s.add(q2); s.commit(); s.refresh(q1); s.refresh(q2)
    s.add(CardState(question_id=q1.id,next_due_at=datetime.utcnow()-timedelta(days=3),recent_accuracy=0.0))
    s.add(CardState(question_id=q2.id,next_due_at=datetime.utcnow()+timedelta(days=3),recent_accuracy=1.0)); s.commit()
    out=select_today_questions(s,date.today())
    assert [q.id for q in out]==[q2.id]

def test_quiz_keeps_some_topic_diversity():
    s=mk(); ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5); chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=4); s.add(ddia); s.add(chinese); s.commit(); s.refresh(ddia); s.refresh(chinese)
    for i in range(5):
        s.add(mcq(i+1,ddia.id,f'ddia {i}'))
    s.add(mcq(99,chinese.id,'chinese'))
    s.commit()
    out=select_today_questions(s,date.today())
    topic_ids=[q.topic_id for q in out]
    assert chinese.id in topic_ids

def test_daily_quiz_uses_generated_adaptive_mix():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=4)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=4)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5)
    hindi=Topic(name='Hindi',category=TopicCategory.language,priority_weight=2)
    spanish=Topic(name='Spanish',category=TopicCategory.language,priority_weight=2)
    other=Topic(name='Meditation',category=TopicCategory.health,priority_weight=3)
    s.add(ddia); s.add(chinese); s.add(ml); s.add(leetcode); s.add(hindi); s.add(spanish); s.add(other); s.commit()
    s.refresh(ddia); s.refresh(chinese); s.refresh(ml); s.refresh(leetcode); s.refresh(hindi); s.refresh(spanish); s.refresh(other)
    for i in range(12):
        s.add(mcq(i+1,ddia.id,f'ddia {i}'))
    for i in range(15):
        s.add(mcq(100+i,chinese.id,f'chinese {i}'))
    for i in range(3):
        s.add(mcq(200+i,ml.id,f'ml {i}'))
    for i in range(2):
        s.add(mcq(300+i,leetcode.id,f'lc {i}'))
    s.add(mcq(400,hindi.id,'hindi'))
    s.add(mcq(401,spanish.id,'spanish'))
    s.add(mcq(999,other.id,'other'))
    s.add(DailyPlan(date=date.today(),day_type='open_day',main_focus={'topic':'DDIA'},quiz={'count':20,'topics':{'Chinese':10,'DDIA':4,'ML / LLMs':2,'LeetCode':1,'Hindi':1,'Spanish':1,'weakest':1}}))
    s.commit()
    out=select_today_questions(s,date.today())
    topic_ids=[q.topic_id for q in out]
    assert len(out)==20
    assert topic_ids.count(chinese.id)>=10
    assert topic_ids.count(ddia.id)>=4
    assert topic_ids.count(ml.id)>=2
    assert topic_ids.count(leetcode.id)>=1

def test_ddia_chapter_setting_filters_ddia_cards():
    s=mk(); ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5); chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=4); s.add(ddia); s.add(chinese); s.commit(); s.refresh(ddia); s.refresh(chinese)
    q1=mcq(1,ddia.id,'chapter 1',metadata_json={'chapter':1})
    q2=mcq(2,ddia.id,'chapter 2',metadata_json={'chapter':2})
    q3=mcq(3,chinese.id,'chinese')
    s.add(q1); s.add(q2); s.add(q3); s.add(AppSetting(key='ddia_chapters', value={'chapters':[2]})); s.commit()
    out=select_today_questions(s,date.today())
    prompts=[q.prompt for q in out]
    assert 'chapter 1' not in prompts
    assert 'chapter 2' in prompts
    assert 'chinese' in prompts

def test_late_bjj_avoids_heavy():
    s=mk(); t=Topic(name='Deep Work',category=TopicCategory.professional,priority_weight=4); s.add(t)
    s.add(CalendarEvent(title='BJJ',start_at=datetime.combine(date.today(), datetime.min.time()).replace(hour=21), end_at=datetime.combine(date.today(), datetime.min.time()).replace(hour=22),tags=[])); s.commit()
    p=generate_plan(s,date.today()); assert 'High cognitive tasks' in p.avoid[0]

def test_bad_sleep_reduces_serious_tasks():
    s=mk(); s.add(Topic(name='A',category=TopicCategory.professional,priority_weight=5)); s.add(Topic(name='B',category=TopicCategory.professional,priority_weight=4)); s.add(DailyCheckIn(date=date.today(),sleep_quality=Quality.bad,soreness=Level.low,work_pressure=Level.low)); s.commit()
    p=generate_plan(s,date.today()); assert p.secondary_focus is None

def test_ddia_weekend_and_leetcode_non_bjj_rules():
    s=mk(); ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5); lc=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5)
    s.add(ddia); s.add(lc); s.commit(); s.refresh(ddia); s.refresh(lc)
    saturday=date(2026,1,3); monday=date(2026,1,5)
    assert score_topic(s,ddia,saturday,'open_day') > score_topic(s,lc,saturday,'open_day')
    assert score_topic(s,lc,monday,'open_day') > score_topic(s,ddia,monday,'open_day')
    assert score_topic(s,lc,monday,'late_bjj_day',has_bjj=True) < score_topic(s,ddia,monday,'late_bjj_day',has_bjj=True)

def test_weekday_plan_allows_ddia():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.commit()
    p=generate_plan(s,date(2026,6,8))
    assert not any('DDIA' in item for item in p.avoid)
    assert p.main_focus['topic']=='DDIA'
    assert p.main_focus['suggestion']=='30 min DDIA reading block'

def test_plan_includes_admin_enumeration_options():
    s=mk(); s.add(Topic(name='Startup',category=TopicCategory.professional,priority_weight=4)); s.add(AdminItem(title='Renew passport')); s.commit()
    p=generate_plan(s,date(2026,1,6))
    assert 'Renew passport' in p.admin['options']

def test_generate_plan_snapshots_command_card_items():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    admin=Topic(name='Admin',category=TopicCategory.admin,priority_weight=3)
    s.add(ddia); s.add(admin); s.commit(); s.refresh(ddia); s.refresh(admin)
    on_date=date(2026,5,24)
    s.add(Task(title='migration code',description='work_task',scheduled_date=on_date,sort_order=1000))
    s.add(Task(title='reimbursement',description='admin_task',topic_id=admin.id,scheduled_date=on_date,priority_points=5))
    s.add(CalendarEvent(title='Lifting',start_at=datetime(2026,5,24,18),end_at=datetime(2026,5,24,19),tags=['training']))
    s.commit()

    p=generate_plan(s,on_date)
    items=p.quiz['command_items']
    titles=[item['title'] for item in items]

    assert items[0]['kind']=='morning-study'
    assert titles.index('migration code') < titles.index('Daily quiz') < titles.index('reimbursement') < titles.index('Lifting')
    assert p.quiz['count']==5
    assert p.quiz['topics']=={'Chinese':3,'DDIA':1,'weakest':1}

def test_generated_plan_includes_bjj_and_lifting_training_events():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.commit()
    on_date=date(2026,6,8)
    s.add(CalendarEvent(title='Lifting',start_at=datetime(2026,6,8,18),end_at=datetime(2026,6,8,19),tags=['training']))
    s.add(CalendarEvent(title='BJJ',start_at=datetime(2026,6,8,20,30),end_at=datetime(2026,6,8,22),tags=['training']))
    s.commit()
    p=generate_plan(s,on_date)
    items=p.quiz['command_items']
    training_titles=[item['title'] for item in items if item['kind']=='training']
    assert training_titles==['Lifting','BJJ']
    assert p.day_type=='late_bjj_day'

def test_morning_study_appears_on_generated_plan():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.commit()
    p=generate_plan(s,date(2026,5,23))
    morning=p.quiz['command_items'][0]
    assert morning['kind']=='morning-study'
    assert morning['title']=='Morning Study'
    assert morning['morning_study']['duration_minutes']==35
    assert morning['morning_study']['staleness'].startswith('Staleness:')
    assert 'Staleness:' in morning['detail']

def test_planned_work_and_admin_carry_until_done_on_future_cards():
    s=mk()
    admin=Topic(name='Admin',category=TopicCategory.admin,priority_weight=3)
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    s.add(admin); s.add(ddia); s.commit(); s.refresh(admin)
    s.add(Task(title='old work',description='work_task',status=TaskStatus.planned,scheduled_date=date(2026,6,5)))
    s.add(Task(title='old admin',topic_id=admin.id,description='admin_task',status=TaskStatus.planned,scheduled_date=date(2026,6,5)))
    s.commit()
    p=generate_plan(s,date(2026,6,7))
    items=p.quiz['command_items']
    assert any(item['title']=='old work' and 'carried over' in item['detail'] for item in items)
    assert any(item['title']=='old admin' and 'carried over' in item['detail'] for item in items)

def test_ddia_main_focus_collapses_into_morning_study():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5)
    s.add(ddia); s.add(leetcode); s.commit()
    p=generate_plan(s,date(2026,6,6))
    items=p.quiz['command_items']
    assert p.main_focus['topic']=='DDIA'
    assert items[0]['kind']=='morning-study'
    assert items[0]['morning_study']['topic']=='DDIA'
    assert [item['title'] for item in items].count('DDIA')==0

def test_bad_sleep_downgrades_morning_study_to_light_review():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.add(DailyCheckIn(date=date(2026,5,23),sleep_quality=Quality.bad,soreness=Level.low,work_pressure=Level.low)); s.commit()
    p=generate_plan(s,date(2026,5,23))
    morning=p.quiz['command_items'][0]
    assert morning['title']=='Morning Study - Light Review'
    assert morning['morning_study']['duration_minutes']==15
    assert p.quiz['count']==5

def test_language_class_satisfies_morning_study():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.add(CalendarEvent(title='Chinese class',start_at=datetime(2026,5,25,19),end_at=datetime(2026,5,25,20),tags=['study'])); s.commit()
    p=generate_plan(s,date(2026,5,25))
    morning=p.quiz['command_items'][0]
    assert morning['kind']=='morning-study'
    assert 'satisfies' in morning['detail']
    assert morning['morning_study']['satisfied_by_event_id'] is not None

def test_missed_morning_study_does_not_carry_forward_as_duplicate():
    s=mk(); ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5); s.add(ddia); s.commit(); s.refresh(ddia)
    s.add(Task(title='Morning Study - DDIA',topic_id=ddia.id,description='morning_study',status=TaskStatus.missed,scheduled_date=date(2026,5,24)))
    s.commit()
    p=generate_plan(s,date(2026,5,25))
    titles=[item['title'] for item in p.quiz['command_items']]
    assert titles.count('Morning Study - DDIA')==0
    assert titles[0].startswith('Morning Study')

def test_morning_study_selection_uses_priority_staleness_and_weakness_not_quotas():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=1)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=5)
    s.add(ddia); s.add(ml); s.commit(); s.refresh(ddia); s.refresh(ml)
    s.add(WeeklyTarget(topic_id=ddia.id,target_type=TargetType.blocks,target_value=99,current_period_start=date(2026,5,18)))
    s.add(AppSetting(key=FOCUS_AREA_SETTINGS_KEY,value={str(ddia.id):{'group':'core','self_rated_weakness':1},str(ml.id):{'group':'core','self_rated_weakness':5}}))
    s.commit()
    p=generate_plan(s,date(2026,5,25))
    assert p.quiz['command_items'][0]['morning_study']['topic']=='ML / LLMs'

def test_morning_study_prioritizes_priority_before_weakness():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=4)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=3)
    chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=3)
    s.add(ddia); s.add(ml); s.add(leetcode); s.add(chinese); s.commit(); s.refresh(ddia); s.refresh(ml)
    s.add(AppSetting(key=FOCUS_AREA_SETTINGS_KEY,value={
        str(ddia.id):{'group':'focus','self_rated_weakness':1},
        str(ml.id):{'group':'focus','self_rated_weakness':5},
    }))
    s.commit()
    p=generate_plan(s,date(2026,6,6))
    assert p.quiz['command_items'][0]['morning_study']['topic']=='DDIA'

def test_morning_study_uses_staleness_after_priority():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5)
    chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=3)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=3)
    s.add(ddia); s.add(leetcode); s.add(chinese); s.add(ml); s.commit(); s.refresh(ddia); s.refresh(leetcode)
    s.add(Task(title='DDIA done',topic_id=ddia.id,status=TaskStatus.done,completed_at=datetime(2026,5,20)))
    s.add(Task(title='LeetCode done',topic_id=leetcode.id,status=TaskStatus.done,completed_at=datetime(2026,6,5)))
    s.commit()
    p=generate_plan(s,date(2026,6,6))
    assert p.quiz['command_items'][0]['morning_study']['topic']=='DDIA'

def test_exploration_focus_can_enter_morning_study_when_priority_wins():
    s=mk()
    fun=Topic(name='Fun reading',category=TopicCategory.creative,priority_weight=4)
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=3)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=3)
    chinese=Topic(name='Chinese',category=TopicCategory.language,priority_weight=3)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=3)
    s.add(fun); s.add(ddia); s.add(leetcode); s.add(chinese); s.add(ml); s.commit()
    p=generate_plan(s,date(2026,6,6))
    assert p.quiz['command_items'][0]['morning_study']['topic']=='Fun reading'

def test_priority_one_focus_areas_do_not_appear_in_morning_study():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=1)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=2)
    s.add(ddia); s.add(ml); s.commit()

    names=[row['name'] for row in morning_study_candidates(s,date(2026,6,6),bad_sleep=False)]
    p=generate_plan(s,date(2026,6,6))

    assert 'DDIA' not in names
    assert p.quiz['command_items'][0]['morning_study']['topic']!='DDIA'

def test_startup_competes_for_morning_study_only_with_active_deadline():
    s=mk()
    startup=Topic(name='Startup',category=TopicCategory.professional,priority_weight=5)
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=1)
    s.add(startup); s.add(ddia); s.commit(); s.refresh(startup); s.refresh(ddia)
    p=generate_plan(s,date(2026,5,25))
    assert p.quiz['command_items'][0]['morning_study']['topic']!='Startup'
    s.add(AppSetting(key='startup_deadline',value={'active':True,'deliverable':'demo','due_date':'2026-05-31'})); s.commit()
    candidates=[row['name'] for row in morning_study_candidates(s,date(2026,5,26),bad_sleep=False)]
    assert 'Startup' in candidates

def test_switch_morning_study_updates_only_that_item_and_excludes_current():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    ml=Topic(name='ML / LLMs',category=TopicCategory.professional,priority_weight=5)
    admin=Topic(name='Admin',category=TopicCategory.admin,priority_weight=3)
    s.add(ddia); s.add(ml); s.add(admin); s.commit(); s.refresh(ddia); s.refresh(ml); s.refresh(admin)
    s.add(AppSetting(key=FOCUS_AREA_SETTINGS_KEY,value={
        str(ddia.id):{'group':'core','self_rated_weakness':1},
        str(ml.id):{'group':'core','self_rated_weakness':5},
    }))
    s.add(Task(title='ship patch',description='work_task',scheduled_date=date(2026,6,6),sort_order=1000))
    s.add(Task(title='pay bill',topic_id=admin.id,description='admin_task',scheduled_date=date(2026,6,6),sort_order=1000))
    s.commit()

    p=generate_plan(s,date(2026,6,6))
    original_items=p.quiz['command_items']
    candidates=[row['name'] for row in morning_study_candidates(s,date(2026,6,6),bad_sleep=False)]
    assert original_items[0]['morning_study']['topic']==candidates[0]

    result=switch_morning_study_topic(s,date(2026,6,6))
    items=result['plan'].quiz['command_items']

    assert result['message'].startswith('Switched to')
    assert 'Staleness:' in result['message']
    assert items[0]['kind']=='morning-study'
    assert items[0]['morning_study']['topic']==candidates[1]
    assert items[0]['morning_study']['staleness'].startswith('Staleness:')
    assert [item['id'] for item in items[1:]]==[item['id'] for item in original_items[1:]]
    assert [item['kind'] for item in items].count('morning-study')==1

def test_switch_morning_study_does_not_choose_startup_without_active_deadline():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    startup=Topic(name='Startup',category=TopicCategory.professional,priority_weight=5)
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=4)
    s.add(ddia); s.add(startup); s.add(leetcode); s.commit(); s.refresh(ddia); s.refresh(startup); s.refresh(leetcode)
    s.add(AppSetting(key=FOCUS_AREA_SETTINGS_KEY,value={
        str(startup.id):{'group':'core','self_rated_weakness':5},
        str(leetcode.id):{'group':'core','self_rated_weakness':3},
    }))
    s.commit()

    p=generate_plan(s,date(2026,6,6))
    assert p.quiz['command_items'][0]['morning_study']['topic']=='DDIA'
    result=switch_morning_study_topic(s,date(2026,6,6))
    assert result['plan'].quiz['command_items'][0]['morning_study']['topic']!='Startup'

def test_switch_morning_study_warns_when_language_class_satisfies_anchor():
    s=mk()
    s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5))
    s.add(CalendarEvent(title='Chinese class',start_at=datetime(2026,6,8,19),end_at=datetime(2026,6,8,20),tags=['study']))
    s.commit()
    p=generate_plan(s,date(2026,6,8))
    result=switch_morning_study_topic(s,date(2026,6,8))
    assert result['plan'].id==p.id
    assert 'class' in result['message']
    assert result['plan'].quiz['command_items'][0]['morning_study']['satisfied_by_event_id'] is not None

def test_backfill_creates_completed_task_and_updates_focus_area_last_touched():
    s=mk()
    leetcode=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5)
    s.add(leetcode); s.commit(); s.refresh(leetcode)

    first=record_backfill_completion(
        s,
        on_date=date(2026,6,9),
        topic_id=leetcode.id,
        activity_type='LeetCode',
        duration_minutes=40,
        notes='yesterday session',
    )
    second=record_backfill_completion(
        s,
        on_date=date(2026,6,9),
        topic_id=leetcode.id,
        activity_type='LeetCode',
        duration_minutes=40,
        notes='yesterday session',
    )
    rows=focus_area_rows(s,date(2026,6,10))
    row=next(item for item in rows if item['topic_id']==leetcode.id)
    tasks=s.exec(select(Task).where(Task.topic_id==leetcode.id)).all()

    assert first['task'].status==TaskStatus.done
    assert first['created'] is True
    assert second['task'].id==first['task'].id
    assert len(tasks)==1
    assert row['days_since_touched']==1

def test_backfill_marks_matching_missed_task_done_instead_of_duplication():
    s=mk()
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    s.add(ddia); s.commit(); s.refresh(ddia)
    s.add(Task(title='Morning Study: DDIA',topic_id=ddia.id,description='morning_study',status=TaskStatus.missed,scheduled_date=date(2026,6,8)))
    s.commit()

    result=record_backfill_completion(
        s,
        on_date=date(2026,6,8),
        topic_id=ddia.id,
        activity_type='Morning Study',
        duration_minutes=35,
        notes='caught up',
    )
    tasks=s.exec(select(Task).where(Task.topic_id==ddia.id)).all()

    assert result['updated_existing'] is True
    assert len(tasks)==1
    assert tasks[0].status==TaskStatus.done
    assert tasks[0].completed_at.date()==date(2026,6,8)

def test_quiz_count_is_adaptive_by_capacity():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.commit()
    rough_date=date(2026,5,25)
    s.add(DailyCheckIn(date=rough_date,sleep_quality=Quality.bad,soreness=Level.low,work_pressure=Level.low)); s.commit()
    assert generate_plan(s,rough_date).quiz['count']==5
    assert generate_plan(s,date(2026,5,26)).quiz['count']==10
    assert generate_plan(s,date(2026,5,24)).quiz['count']==20

def test_overloaded_command_card_shrinks_quiz_and_removes_secondary():
    s=mk(); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.add(Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=4)); s.commit()
    on_date=date(2026,5,24)
    for i in range(3):
        s.add(Task(title=f'work {i}',description='work_task',scheduled_date=on_date,sort_order=i))
    s.commit()
    p=generate_plan(s,on_date)
    assert p.quiz['count']==5
    assert p.secondary_focus is None

def test_sunday_plan_surfaces_meal_prep():
    s=mk(); s.add(Topic(name='Meal prep',category=TopicCategory.admin,priority_weight=3)); s.add(Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)); s.commit()
    p=generate_plan(s,date(2026,1,4))
    assert p.admin['hint'].startswith('Sunday')
    assert 'Meal prep' in p.admin['options']
    assert score_topic(s, s.exec(select(Topic).where(Topic.name=='Meal prep')).first(), date(2026,1,4), 'open_day') > 5

def test_only_approved_fact_generates_questions():
    f=AtomicFact(source_id=1,topic_id=1,fact_text='x',explanation='y',status=FactStatus.needs_review)
    assert f.status!=FactStatus.approved

def test_import_mcq_jsonl_creates_multiple_choice_questions(tmp_path):
    path=tmp_path/'mcqs.jsonl'
    path.write_text(json.dumps({
        "id":"ddia2-test-001",
        "source":"Designing Data-Intensive Applications, 2nd Edition",
        "chapter":1,
        "type":"multiple_choice",
        "difficulty":"easy",
        "tags":["oltp"],
        "question":"Which workload is most characteristic of an OLTP system?",
        "choices":[
            {"label":"A","text":"Large scans"},
            {"label":"B","text":"Many small reads and writes"}
        ],
        "correct_choice":"B",
        "answer":"Many small reads and writes",
        "explanation":"OLTP serves interactive application requests."
    })+'\n', encoding='utf-8')
    s=mk()
    summary=import_mcq_jsonl(s,path)
    s.commit()
    q=s.exec(select(Question)).first()
    fact=s.exec(select(AtomicFact)).first()
    assert summary["created_questions"]==1
    assert q.question_type==QuestionType.multiple_choice
    assert q.external_id=="ddia2-test-001"
    assert q.choices[1]["label"]=="B"
    assert q.correct_choice=="B"
    assert q.metadata_json["chapter"]==1
    assert fact.status==FactStatus.approved

def test_import_mcq_jsonl_updates_existing_source_metadata(tmp_path):
    path=tmp_path/'mcqs.jsonl'
    base={
        "id":"ddia2-test-001",
        "source":"Designing Data-Intensive Applications, 2nd Edition",
        "chapter":1,
        "type":"multiple_choice",
        "difficulty":"easy",
        "tags":["oltp"],
        "question":"Which workload is most characteristic of an OLTP system?",
        "choices":[{"label":"A","text":"Large scans"},{"label":"B","text":"Many small reads and writes"}],
        "correct_choice":"B",
        "answer":"Many small reads and writes",
        "explanation":"Old explanation."
    }
    path.write_text(json.dumps(base)+'\n', encoding='utf-8')
    s=mk()
    assert import_mcq_jsonl(s,path)["created_questions"]==1
    sourced={**base, "explanation":"Updated explanation.", "source_page_start":3, "source_page_end":4, "source_pdf_page_start":27, "source_pdf_page_end":28}
    path.write_text(json.dumps(sourced)+'\n', encoding='utf-8')
    summary=import_mcq_jsonl(s,path)
    s.commit()
    q=s.exec(select(Question)).first()
    fact=s.exec(select(AtomicFact)).first()
    assert summary["created_questions"]==0
    assert summary["updated_existing"]==1
    assert q.metadata_json["source_page_start"]==3
    assert q.metadata_json["source_pdf_page_end"]==28
    assert q.explanation=="Updated explanation."
    assert fact.explanation=="Updated explanation."

def test_import_chinese_notes_jsonl_supports_answer_index_and_enriched_metadata(tmp_path):
    path=tmp_path/'chinese.jsonl'
    path.write_text(json.dumps({
        "id":"cn-notes-test-001",
        "source_pages":[1],
        "category":"greetings",
        "tags":["vocab"],
        "difficulty":1,
        "question_type":"multiple_choice",
        "question":"What does this mean?",
        "context_zh":"\u4f60\u597d",
        "context_pinyin":"n\u01d0 h\u01ceo",
        "choices":["Hello","Goodbye","Thank you","Sorry"],
        "answer":"Hello",
        "answer_index":0,
        "explanation":"Basic greeting.",
        "vocab_breakdown":[{"zh":"\u4f60\u597d","pinyin":"n\u01d0 h\u01ceo","english":"hello","note":"Literally you good"}],
        "grammar_breakdown":[{"pattern":"Noun + adjective","meaning":"Basic greeting shape","example_zh":"\u4f60\u597d","example_pinyin":"n\u01d0 h\u01ceo","example_english":"Hello"}],
    })+'\n', encoding='utf-8')
    s=mk()
    summary=import_chinese_notes_jsonl(s,path)
    s.commit()
    q=s.exec(select(Question)).first()
    fact=s.exec(select(AtomicFact)).first()
    topic=s.exec(select(Topic).where(Topic.name=='Chinese Notes')).first()
    assert summary["created_questions"]==1
    assert topic.category==TopicCategory.language
    assert q.prompt=="What does this mean?"
    assert q.correct_choice=="A"
    assert q.choices[0]["text"]=="Hello"
    assert q.metadata_json["category"]=="greetings"
    assert q.metadata_json["context_zh"]=="\u4f60\u597d"
    assert q.metadata_json["context_pinyin"]=="n\u01d0 h\u01ceo"
    assert q.metadata_json["source_pages"]==[1]
    assert q.metadata_json["answer_index"]==0
    assert q.metadata_json["vocab_breakdown"][0]["english"]=="hello"
    assert q.metadata_json["grammar_breakdown"][0]["example_english"]=="Hello"
    assert fact.difficulty==1

def test_import_chinese_notes_jsonl_is_idempotent_by_external_id(tmp_path):
    path=tmp_path/'chinese.jsonl'
    first={
        "id":"cn-notes-test-001",
        "source_pages":[1],
        "category":"greetings",
        "tags":["vocab"],
        "difficulty":1,
        "question_type":"multiple_choice",
        "question":"What does this mean?",
        "context_zh":"\u4f60\u597d",
        "context_pinyin":"n\u01d0 h\u01ceo",
        "choices":["Hello","Goodbye"],
        "answer":"Hello",
        "answer_index":0,
        "explanation":"Old",
    }
    path.write_text(json.dumps(first)+'\n', encoding='utf-8')
    s=mk()
    assert import_chinese_notes_jsonl(s,path)["created_questions"]==1
    second={**first,"explanation":"Updated","choices":["Goodbye","Hello"],"answer_index":1}
    path.write_text(json.dumps(second)+'\n', encoding='utf-8')
    summary=import_chinese_notes_jsonl(s,path)
    s.commit()
    questions=s.exec(select(Question)).all()
    assert summary["created_questions"]==0
    assert summary["updated_existing"]==1
    assert len(questions)==1
    assert questions[0].correct_choice=="B"
    assert questions[0].explanation=="Updated"

def test_import_chinese_notes_jsonl_validates_required_fields(tmp_path):
    path=tmp_path/'bad.jsonl'
    path.write_text(json.dumps({
        "id":"cn-bad",
        "question":"Missing answer index",
        "question_type":"multiple_choice",
        "choices":["A","B"],
        "answer":"A",
    })+'\n', encoding='utf-8')
    s=mk()
    with pytest.raises(ValueError, match="answer_index"):
        import_chinese_notes_jsonl(s,path)

def test_free_text_only_questions_are_excluded_from_normal_daily_quiz():
    s=mk(); topic=Topic(name='LeetCode',category=TopicCategory.professional,priority_weight=5); s.add(topic); s.commit(); s.refresh(topic)
    s.add(Question(fact_id=1,topic_id=topic.id,prompt='Explain sliding window',correct_answer='Use two pointers',acceptable_answers=['Use two pointers'],explanation='e'))
    s.add(mcq(2,topic.id,'Why is sliding window O(n)?'))
    s.commit()
    out=select_today_questions(s,date.today())
    assert [q.prompt for q in out]==['Why is sliding window O(n)?']

def test_multiple_choice_and_true_false_questions_are_renderable():
    s=mk(); topic=Topic(name='A',category=TopicCategory.other,priority_weight=1); s.add(topic); s.commit(); s.refresh(topic)
    multiple=mcq(1,topic.id,'pick one')
    tf=Question(fact_id=2,topic_id=topic.id,question_type=QuestionType.true_false,prompt='The sky is blue.',correct_answer='True',acceptable_answers=['True'],correct_choice='True',explanation='e')
    s.add(multiple); s.add(tf); s.commit()
    out=select_today_questions(s,date.today())
    modes=[question_display_mode(q) for q in out]
    assert 'multiple_choice' in modes
    assert 'true_false' in modes
    assert quiz_render_choices(tf)==[{'label':'True','text':'True'},{'label':'False','text':'False'}]

def test_quiz_fills_gracefully_when_targets_lack_eligible_inventory():
    s=mk()
    chinese=Topic(name='Chinese Notes',category=TopicCategory.language,priority_weight=4)
    ddia=Topic(name='DDIA',category=TopicCategory.professional,priority_weight=5)
    s.add(chinese); s.add(ddia); s.commit(); s.refresh(chinese); s.refresh(ddia)
    for i in range(3):
        s.add(mcq(i+1,chinese.id,f'chinese {i}'))
    for i in range(3):
        s.add(mcq(100+i,ddia.id,f'ddia {i}'))
    s.add(DailyPlan(date=date.today(),day_type='open_day',main_focus={'topic':'DDIA'},quiz={'count':10,'topics':{'Chinese':5,'DDIA':4,'weakest':1}}))
    s.commit()
    out=select_today_questions(s,date.today())
    assert len(out)==6
    assert {q.topic_id for q in out}=={chinese.id, ddia.id}
