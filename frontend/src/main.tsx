import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const env = (import.meta as any).env;
const productionApi = 'https://arjunsheep-api.fly.dev';
const frontendHosts = ['arjunsheep.vercel.app'];
const isProductionFrontend =
  frontendHosts.includes(window.location.hostname) ||
  window.location.hostname.endsWith('-megabird87-1408s-projects.vercel.app');
const defaultApi = isProductionFrontend ? productionApi : env.VITE_API_URL || productionApi;
const defaultPassword = env.VITE_APP_PASSWORD || '';

type Tab = 'Today' | 'Quiz' | 'Tasks' | 'Focus Areas' | 'Settings';
type Grade = 'again' | 'hard' | 'good' | 'easy';
type TaskStatus = 'planned' | 'done' | 'missed' | 'skipped';
type TaskRowMode = 'status' | 'priority' | 'priority-status' | 'points-status';

type Topic = {
  id: number;
  name: string;
  category: string;
  priority_weight: number;
  active: boolean;
};

type WeeklyTarget = {
  id: number;
  topic_id: number;
  target_type: string;
  target_value: number;
  current_period_start: string;
  active: boolean;
};

type Task = {
  id: number;
  topic_id?: number | null;
  title: string;
  description?: string | null;
  energy_cost: string;
  duration_minutes: number;
  status: TaskStatus;
  scheduled_date?: string | null;
  completed_at?: string | null;
  sort_order?: number;
  priority_points?: number;
  created_at?: string;
};

function taskPriority(task: Task) {
  return Math.max(1, Math.min(5, Number(task.priority_points || 3)));
}

type Source = {
  id: number;
  topic_id: number;
  title: string;
  source_type: string;
  raw_text: string;
  source_ref?: string | null;
};

type Choice = {
  label: string;
  text: string;
};

type QuizDisplayMode = 'multiple_choice' | 'true_false' | 'reveal_only';

type Fact = {
  id: number;
  source_id: number;
  topic_id: number;
  fact_text: string;
  explanation: string;
  tags: string[];
  status: 'needs_review' | 'approved' | 'rejected';
};

type Question = {
  id: number;
  fact_id: number;
  topic_id: number;
  question_type?: string;
  prompt: string;
  correct_answer: string;
  acceptable_answers: string[];
  distractors?: string[] | null;
  choices?: Choice[];
  render_choices?: Choice[];
  correct_choice?: string | null;
  display_mode?: QuizDisplayMode;
  answer_type_label?: string;
  metadata_json?: Record<string, any>;
  explanation: string;
  active: boolean;
};

type CommandCardItem = {
  id: string;
  title: string;
  detail: string;
  kind: string;
  event_id?: number | null;
  task_id?: number | null;
  focus_action?: boolean;
  morning_study_action?: boolean;
  morning_study?: {
    topic_id?: number | null;
    topic?: string;
    duration_minutes?: number;
    reason?: string;
    staleness?: string;
    days_since_touched?: number | null;
    routine?: string;
    satisfied_by_event_id?: number | null;
  };
};

type Plan = {
  id?: number;
  date?: string;
  day_type?: string;
  main_focus?: { topic?: string; score?: number; minutes?: number; suggestion?: string | null };
  secondary_focus?: { topic?: string; score?: number; minutes?: number; suggestion?: string | null } | null;
  training?: { hint?: string } | null;
  admin?: { hint?: string; options?: string[] } | null;
  quiz?: {
    count?: number;
    topics?: Record<string, number>;
    command_items?: CommandCardItem[];
    capacity?: string;
    label?: string;
    weighted_load?: number;
  };
  avoid?: string[];
};

type FocusArea = {
  topic_id: number;
  name: string;
  category: string;
  group: 'focus' | 'exploration';
  priority: number;
  self_rated_weakness: number;
  quiz_weakness?: number | null;
  combined_weakness: number;
  last_touched?: string | null;
  days_since_touched?: number | null;
  momentum: string;
  needs_attention: boolean;
  active: boolean;
};

type StartupDeadline = {
  active: boolean;
  deliverable: string;
  due_date?: string | null;
};

type DdiaChapterSettings = {
  chapters: number[];
  available_chapters: number[];
};

type DailySettings = {
  date: string;
  work_task_target: number;
};

type ActiveCardDate = {
  date: string;
};

type BackfillForm = {
  date: string;
  topic_id: number | '';
  activity_type: string;
  duration_minutes: string;
  notes: string;
};

type CheckIn = {
  id?: number;
  date: string;
  sleep_quality: 'bad' | 'meh' | 'good';
  soreness: 'low' | 'medium' | 'high';
  work_pressure: 'low' | 'medium' | 'high';
  notes?: string | null;
};

type CalendarEvent = {
  id: number;
  title: string;
  start_at: string;
  end_at: string;
  source: string;
  tags: string[];
};

type SetupState = {
  sleep_quality: CheckIn['sleep_quality'];
  soreness: CheckIn['soreness'];
  work_pressure: CheckIn['work_pressure'];
  training: 'none' | 'bjj' | 'lifting' | 'both' | 'other';
  chinese_class: 'no' | 'yes';
  social_commitment: 'no' | 'yes';
};

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
};

const tabs: Tab[] = ['Today', 'Quiz', 'Tasks', 'Focus Areas', 'Settings'];
const targetTypes = ['blocks', 'minutes', 'questions', 'sessions', 'binary'];
const backfillActivityTypes = [
  'Morning Study',
  'LeetCode',
  'DDIA',
  'ML / LLMs',
  'Language study/class',
  'Meditation study',
  'Useful reading',
  'Admin',
  'Training',
  'Other',
];
const focusGroups = [
  { key: 'focus', title: 'Focus' },
  { key: 'exploration', title: 'Exploration' },
] as const;
const categoryOrder = [
  { key: 'professional', title: 'Professional' },
  { key: 'language', title: 'Study' },
  { key: 'training', title: 'Training' },
  { key: 'admin', title: 'Admin' },
  { key: 'creative', title: 'Creative' },
  { key: 'social', title: 'Social' },
  { key: 'health', title: 'Health' },
  { key: 'other', title: 'Other' },
];

function localDateString(date = new Date()) {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return shifted.toISOString().slice(0, 10);
}

function completionTimestampForDate(dateString: string) {
  return `${dateString}T12:00:00`;
}

function weekStart(dateString: string) {
  const date = new Date(`${dateString}T00:00:00`);
  const day = date.getDay() || 7;
  date.setDate(date.getDate() - day + 1);
  return localDateString(date);
}

function formatDate(dateString: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date(`${dateString}T12:00:00`));
}

function formatTime(dateString: string) {
  return new Date(dateString).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function titleCase(value?: string) {
  if (!value) return 'Not set';
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function focusGroupTitle(value?: string) {
  const group = focusGroups.find((item) => item.key === value);
  return group?.title || titleCase(value);
}

function lastTouchedText(area: FocusArea) {
  if (area.days_since_touched === null || area.days_since_touched === undefined) return 'No recent touch logged';
  if (area.days_since_touched === 0) return 'Today';
  if (area.days_since_touched === 1) return 'Yesterday';
  return `${area.days_since_touched} days ago`;
}

function displayCategory(value?: string) {
  if (!value) return 'Unmapped';
  if (value === 'language') return 'Study';
  return titleCase(value);
}

function getChoices(question?: Question): Choice[] {
  if (!question) return [];
  if (question.render_choices?.length) return question.render_choices;
  if (question.choices?.length) return question.choices;
  if (question.distractors?.length) {
    return [question.correct_answer, ...question.distractors].map((text, index) => ({
      label: String.fromCharCode(65 + index),
      text,
    }));
  }
  return [];
}

function getDisplayMode(question?: Question): QuizDisplayMode {
  if (!question) return 'reveal_only';
  if (question.display_mode) return question.display_mode;
  if (question.question_type === 'true_false') return 'true_false';
  if (getChoices(question).length) return 'multiple_choice';
  const answer = normalizedAnswer(question.correct_answer || '');
  if (answer === 'true' || answer === 'false') return 'true_false';
  return 'reveal_only';
}

function answerTypeLabel(question?: Question) {
  if (question?.answer_type_label) return question.answer_type_label;
  const mode = getDisplayMode(question);
  if (mode === 'multiple_choice') return 'Multiple choice';
  if (mode === 'true_false') return 'True/False';
  return 'Reveal-only';
}

function normalizedAnswer(value: string) {
  return value.trim().toLowerCase();
}

function isAnswerCorrect(question: Question, userAnswer: string) {
  const normalized = normalizedAnswer(userAnswer);
  if (!normalized) return null;

  const choices = getChoices(question);
  const selectedChoice = choices.find(
    (choice) =>
      normalizedAnswer(choice.label) === normalized ||
      normalizedAnswer(choice.text) === normalized ||
      normalizedAnswer(`${choice.label}. ${choice.text}`) === normalized,
  );

  if (question.correct_choice && selectedChoice) {
    return normalizedAnswer(selectedChoice.label) === normalizedAnswer(question.correct_choice);
  }

  if (question.correct_choice && normalized === normalizedAnswer(question.correct_choice)) return true;
  const accepted = [question.correct_answer, ...(question.acceptable_answers || [])].map(normalizedAnswer);
  return accepted.includes(normalized);
}

function correctAnswerText(question: Question) {
  const choice = getChoices(question).find((item) => normalizedAnswer(item.label) === normalizedAnswer(question.correct_choice || ''));
  if (choice && !['true', 'false'].includes(normalizedAnswer(choice.label))) {
    return `${choice.label}. ${choice.text}`;
  }
  return choice?.text || question.correct_answer;
}

function formatRange(
  start: unknown,
  end: unknown,
  singleLabel: string,
  rangeLabel: string,
) {
  const startNumber = Number(start);
  if (!Number.isFinite(startNumber)) return '';
  const endNumber = Number(end);
  if (Number.isFinite(endNumber) && endNumber !== startNumber) {
    return `${rangeLabel} ${startNumber}-${endNumber}`;
  }
  return `${singleLabel} ${startNumber}`;
}

function getSourceCitation(question?: Question) {
  const metadata = question?.metadata_json || {};
  const source = String(metadata.short_source || metadata.source_title || metadata.source || '').trim();
  const sourceName = source.includes('Data-Intensive') ? 'DDIA2' : source;
  const details = [];

  if (metadata.chapter !== undefined && metadata.chapter !== null) details.push(`Ch. ${metadata.chapter}`);
  if (metadata.section) details.push(String(metadata.section));

  const bookPages = formatRange(
    metadata.source_page_start ?? metadata.page_start,
    metadata.source_page_end ?? metadata.page_end,
    'p.',
    'pp.',
  );
  const pdfPages = formatRange(
    metadata.source_pdf_page_start ?? metadata.pdf_page_start,
    metadata.source_pdf_page_end ?? metadata.pdf_page_end,
    'PDF p.',
    'PDF pp.',
  );
  const sourcePages = Array.isArray(metadata.source_pages)
    ? metadata.source_pages
        .map((page: unknown) => Number(page))
        .filter((page: number) => Number.isFinite(page))
    : [];
  if (bookPages) details.push(bookPages);
  if (!bookPages && sourcePages.length === 1) details.push(`p. ${sourcePages[0]}`);
  if (!bookPages && sourcePages.length > 1) details.push(`pp. ${sourcePages.join(', ')}`);
  if (pdfPages) details.push(`(${pdfPages})`);

  if (!sourceName && !details.length) return '';
  return sourceName ? `${sourceName}: ${details.join(', ')}` : details.join(', ');
}

function isFrontendApiUrl(value: string) {
  const trimmed = value.trim().replace(/\/$/, '');
  if (!trimmed || trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.origin === window.location.origin ||
      frontendHosts.includes(parsed.hostname) ||
      parsed.hostname.endsWith('-megabird87-1408s-projects.vercel.app')
    );
  } catch {
    return true;
  }
}

function isLocalApiUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1';
  } catch {
    return false;
  }
}

function storedApiBase() {
  const stored = localStorage.getItem('command-card-api-url') || '';
  if (isProductionFrontend && !isLocalApiUrl(stored)) {
    localStorage.removeItem('command-card-api-url');
    return productionApi;
  }
  if (stored && isFrontendApiUrl(stored)) {
    localStorage.removeItem('command-card-api-url');
    return defaultApi;
  }
  return stored || defaultApi;
}

function isHeaderSafe(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 255) return false;
  }
  return true;
}

function storedPassword() {
  const saved = localStorage.getItem('command-card-password') || defaultPassword;
  if (isHeaderSafe(saved)) return saved;
  localStorage.removeItem('command-card-password');
  return '';
}

function quizSessionStorageKey(date: string, chapters: number[], profile: string) {
  const chapterKey = chapters.length ? chapters.slice().sort((a, b) => a - b).join('-') : 'all';
  return `command-card-quiz-session:v3:${date}:${chapterKey}:${profile}`;
}

function readStoredQuizSession(key: string, fetchedQuiz: Question[]) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Question[];
    if (!Array.isArray(stored) || !stored.length) return null;
    const fetchedById = new Map(fetchedQuiz.map((question) => [question.id, question]));
    const merged = stored
      .filter((question) => Number.isFinite(question?.id))
      .map((question) => fetchedById.get(question.id) || question);
    if (!merged.length) return null;
    const seen = new Set(merged.map((question) => question.id));
    const appended = fetchedQuiz.filter((question) => !seen.has(question.id));
    return [...merged, ...appended].slice(0, Math.max(merged.length, fetchedQuiz.length));
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function quizStorageProfile(plan: Plan | null, fetchedQuiz: Question[]) {
  const quizPlan = plan?.quiz || {};
  const topics = quizPlan.topics
    ? Object.entries(quizPlan.topics)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, count]) => `${name}${count}`)
        .join('-')
    : '';
  return `${quizPlan.capacity || 'unplanned'}-${quizPlan.count || fetchedQuiz.length}-${topics || 'ranked'}`;
}

function stableQuizSession(date: string, chapters: number[], fetchedQuiz: Question[], plan: Plan | null) {
  const key = quizSessionStorageKey(date, chapters, quizStorageProfile(plan, fetchedQuiz));
  const stored = readStoredQuizSession(key, fetchedQuiz);
  if (stored) {
    localStorage.setItem(key, JSON.stringify(stored));
    return stored;
  }
  if (fetchedQuiz.length) localStorage.setItem(key, JSON.stringify(fetchedQuiz));
  return fetchedQuiz;
}

function clearQuizSessionsForDate(date: string) {
  const legacyPrefix = `command-card-quiz-session:${date}:`;
  const prefix = `command-card-quiz-session:v2:${date}:`;
  const currentPrefix = `command-card-quiz-session:v3:${date}:`;
  Object.keys(localStorage)
    .filter((key) => key.startsWith(currentPrefix) || key.startsWith(prefix) || key.startsWith(legacyPrefix))
    .forEach((key) => localStorage.removeItem(key));
}

function Button({ variant = 'secondary', size = 'md', className = '', ...props }: ButtonProps) {
  return (
    <button
      className={`button button-${variant} button-${size} ${className}`.trim()}
      {...props}
    />
  );
}

function IconButton({
  label,
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button type="button" className={`icon-button ${className}`.trim()} aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M6 7l1 14h10l1-14" />
      <path d="M9 7V4h6v3" />
    </svg>
  );
}

function Card({
  children,
  className = '',
  tone = 'default',
}: {
  children: React.ReactNode;
  className?: string;
  tone?: 'default' | 'hero' | 'muted';
}) {
  return <section className={`card card-${tone} ${className}`.trim()}>{children}</section>;
}

function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'good' | 'warning' | 'danger' | 'accent';
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function ProgressBar({ value, label }: { value: number; label?: string }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="progress-wrap" aria-label={label}>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${clamped}%` }} />
      </div>
      {label ? <span className="progress-label">{label}</span> : null}
    </div>
  );
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          className={option.value === value ? 'segment active' : 'segment'}
          type="button"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

function SectionHeader({
  eyebrow,
  title,
  action,
}: {
  eyebrow?: string;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="section-header">
      <div>
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h2>{title}</h2>
      </div>
      {action ? <div className="section-action">{action}</div> : null}
    </div>
  );
}

function App() {
  const actualToday = localDateString();
  const loadedDateRef = useRef('');
  const [cardDate, setCardDate] = useState(
    () => localStorage.getItem('command-card-active-date') || localDateString(),
  );
  const today = cardDate;
  const [activeTab, setActiveTab] = useState<Tab>('Today');
  const [apiBase, setApiBase] = useState(
    () => storedApiBase(),
  );
  const [appPassword, setAppPassword] = useState(
    () => storedPassword(),
  );
  const [settingsDraft, setSettingsDraft] = useState({ apiBase, appPassword });
  const [unlockPassword, setUnlockPassword] = useState(
    () => storedPassword(),
  );

  const [plan, setPlan] = useState<Plan | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [targets, setTargets] = useState<WeeklyTarget[]>([]);
  const [focusAreas, setFocusAreas] = useState<FocusArea[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [facts, setFacts] = useState<Fact[]>([]);
  const [approvedFacts, setApprovedFacts] = useState<Fact[]>([]);
  const [quiz, setQuiz] = useState<Question[]>([]);
  const [checkin, setCheckin] = useState<CheckIn | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [ddiaSettings, setDdiaSettings] = useState<DdiaChapterSettings>({
    chapters: [],
    available_chapters: [],
  });
  const [selectedDdiaChapters, setSelectedDdiaChapters] = useState<number[]>([]);
  const [dailySettings, setDailySettings] = useState<DailySettings>({
    date: today,
    work_task_target: 1,
  });
  const [startupDeadline, setStartupDeadline] = useState<StartupDeadline>({
    active: false,
    deliverable: '',
    due_date: '',
  });
  const [workTaskTarget, setWorkTaskTarget] = useState(1);

  const [setup, setSetup] = useState<SetupState>({
    sleep_quality: 'meh',
    soreness: 'medium',
    work_pressure: 'medium',
    training: 'none',
    chinese_class: 'no',
    social_commitment: 'no',
  });
  const [workTaskTitle, setWorkTaskTitle] = useState('');
  const [adminTaskTitle, setAdminTaskTitle] = useState('');
  const [adminTaskPriority, setAdminTaskPriority] = useState(3);
  const [commandMessage, setCommandMessage] = useState('');
  const [backfillMessage, setBackfillMessage] = useState('');
  const [backfill, setBackfill] = useState<BackfillForm>({
    date: today,
    topic_id: '',
    activity_type: 'Morning Study',
    duration_minutes: '35',
    notes: '',
  });
  const [newTopicName, setNewTopicName] = useState('');
  const [newTopicCategory, setNewTopicCategory] = useState('professional');
  const [newTopicPriority, setNewTopicPriority] = useState(3);
  const [newFocusGroup, setNewFocusGroup] = useState<FocusArea['group']>('focus');
  const [newFocusWeakness, setNewFocusWeakness] = useState(3);
  const [targetTopicId, setTargetTopicId] = useState<number | ''>('');
  const [targetType, setTargetType] = useState('blocks');
  const [targetValue, setTargetValue] = useState(1);
  const [noteTopicId, setNoteTopicId] = useState<number | ''>('');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [quizIndex, setQuizIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [answerRevealed, setAnswerRevealed] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [activeDateReady, setActiveDateReady] = useState(false);

  const topicById = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics]);
  const sourceById = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  const factById = useMemo(() => new Map([...facts, ...approvedFacts].map((fact) => [fact.id, fact])), [facts, approvedFacts]);

  const cardOpenTasks = tasks.filter(taskIsOpenForCard);
  const adminTopic = topics.find((topic) => topic.name.toLowerCase() === 'admin');
  const mainTopic = topics.find(
    (topic) => topic.name.toLowerCase() === plan?.main_focus?.topic?.toLowerCase(),
  );
  const mainActionTask =
    cardOpenTasks.find((task) => mainTopic && task.topic_id === mainTopic.id) ||
    cardOpenTasks.find((task) => task.description === 'work_task') ||
    null;

  async function requestJson<T>(path: string, options: RequestInit & { body?: unknown } = {}) {
    const passwordForHeader = appPassword.trim();
    if (!isHeaderSafe(passwordForHeader)) {
      localStorage.removeItem('command-card-password');
      setAppPassword('');
      setUnlockPassword('');
      setSettingsDraft((current) => ({ ...current, appPassword: '' }));
      throw new Error('Saved password has unsupported characters. Re-enter the app password to unlock.');
    }

    const body =
      options.body && typeof options.body !== 'string'
        ? JSON.stringify(options.body)
        : (options.body as BodyInit | null | undefined);
    const requestInit = {
      ...options,
      body,
      headers: {
        'Content-Type': 'application/json',
        'x-app-password': passwordForHeader,
        ...(options.headers || {}),
      },
    };
    const apiUrl = (baseValue: string) =>
      `${baseValue.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;

    const parseJson = async (response: Response, retried = false): Promise<T> => {
      if (!response.ok) {
        if (response.status === 401) {
          localStorage.removeItem('command-card-password');
          setAppPassword('');
          setUnlockPassword('');
          setSettingsDraft((current) => ({ ...current, appPassword: '' }));
          throw new Error('Password needed. Unlock Command Card to load your saved state.');
        }
        const detail = await response.text().catch(() => '');
        throw new Error(detail || `Request failed (${response.status})`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return response.json() as Promise<T>;
      }

      const detail = await response.text().catch(() => '');
      const looksLikeHtml = detail.trim().startsWith('<!doctype') || detail.trim().startsWith('<html');
      if (looksLikeHtml && !retried) {
        localStorage.removeItem('command-card-api-url');
        const fallbackApi = isProductionFrontend ? productionApi : defaultApi;
        setApiBase(fallbackApi);
        setSettingsDraft((current) => ({ ...current, apiBase: fallbackApi }));
        return parseJson(await fetch(apiUrl(fallbackApi), requestInit), true);
      }

      if (looksLikeHtml) {
        throw new Error('The API URL is still returning the frontend instead of the backend.');
      }
      throw new Error(`Expected JSON from API but got ${contentType || 'a non-JSON response'}.`);
    };

    return parseJson(await fetch(apiUrl(apiBase), requestInit));
  }

  function mergeOpenTasksForDate(openTasks: Task[], dateString: string) {
    setTasks((current) => {
      const openIds = new Set(openTasks.map((task) => task.id));
      const merged = current
        .filter((task) => !taskIsOpenForDate(task, dateString) || openIds.has(task.id))
        .map((task) => openTasks.find((nextTask) => nextTask.id === task.id) || task);
      const known = new Set(merged.map((task) => task.id));
      return [...merged, ...openTasks.filter((task) => !known.has(task.id))];
    });
  }

  async function loadData() {
    if (!appPassword) {
      setError('');
      return;
    }

    setLoading(true);
    try {
      const [
        nextPlan,
        nextCheckin,
        nextQuiz,
        nextTopics,
        nextTargets,
        nextFocusAreas,
        nextTasks,
        nextEvents,
        nextDdiaSettings,
        nextDailySettings,
        nextStartupDeadline,
      ] = await Promise.all([
        requestJson<Plan | null>(`/api/plan/today?date=${today}`),
        requestJson<CheckIn | null>(`/api/checkin?date=${today}`),
        requestJson<Question[]>(`/api/quiz/today?date=${today}`),
        requestJson<Topic[]>('/api/topics'),
        requestJson<WeeklyTarget[]>('/api/weekly-targets'),
        requestJson<FocusArea[]>('/api/focus-areas'),
        requestJson<Task[]>('/api/tasks'),
        requestJson<CalendarEvent[]>(`/api/calendar/events?date=${today}`),
        requestJson<DdiaChapterSettings>('/api/settings/ddia-chapters'),
        requestJson<DailySettings>(`/api/settings/daily?date=${today}`),
        requestJson<StartupDeadline>('/api/settings/startup-deadline'),
      ]);

      setPlan(nextPlan);
      const stableQuiz = stableQuizSession(today, nextDdiaSettings.chapters || [], nextQuiz, nextPlan);
      setCheckin(nextCheckin);
      setQuiz(stableQuiz);
      setTopics(nextTopics);
      setTargets(nextTargets);
      setFocusAreas(nextFocusAreas);
      setTasks(nextTasks);
      setEvents(nextEvents);
      setDdiaSettings(nextDdiaSettings);
      setSelectedDdiaChapters(nextDdiaSettings.chapters || []);
      setDailySettings(nextDailySettings);
      setStartupDeadline(nextStartupDeadline);
      setWorkTaskTarget(nextDailySettings.work_task_target);
      loadedDateRef.current = today;
      setError('');
      setQuizIndex((current) => (current >= stableQuiz.length ? 0 : current));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!appPassword) {
      setActiveDateReady(false);
      return;
    }

    let cancelled = false;
    async function boot() {
      setLoading(true);
      try {
        const activeCardDate = await requestJson<ActiveCardDate>('/api/settings/active-card-date');
        if (cancelled) return;
        const nextDate = activeCardDate.date || today;
        localStorage.setItem('command-card-active-date', nextDate);
        setActiveDateReady(true);
        if (nextDate !== today) {
          setCardDate(nextDate);
          setQuizIndex(0);
          setAnswer('');
          setAnswerRevealed(false);
          setQuizFeedback('');
          setError('');
          return;
        }
        await loadData();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadedDateRef.current = '';
    boot();
    return () => {
      cancelled = true;
    };
  }, [apiBase, appPassword]);

  async function loadDateData() {
    if (!appPassword || !topics.length) return loadData();

    setLoading(true);
    try {
      const [
        nextPlan,
        nextCheckin,
        nextQuiz,
        nextOpenTasks,
        nextEvents,
        nextDailySettings,
      ] = await Promise.all([
        requestJson<Plan | null>(`/api/plan/today?date=${today}`),
        requestJson<CheckIn | null>(`/api/checkin?date=${today}`),
        requestJson<Question[]>(`/api/quiz/today?date=${today}`),
        requestJson<Task[]>(`/api/tasks?open_for_date=${today}`),
        requestJson<CalendarEvent[]>(`/api/calendar/events?date=${today}`),
        requestJson<DailySettings>(`/api/settings/daily?date=${today}`),
      ]);

      setPlan(nextPlan);
      const stableQuiz = stableQuizSession(today, selectedDdiaChapters, nextQuiz, nextPlan);
      setCheckin(nextCheckin);
      setQuiz(stableQuiz);
      mergeOpenTasksForDate(nextOpenTasks, today);
      setEvents(nextEvents);
      setDailySettings(nextDailySettings);
      setWorkTaskTarget(nextDailySettings.work_task_target);
      loadedDateRef.current = today;
      setQuizIndex((current) => (current >= stableQuiz.length ? 0 : current));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!activeDateReady || !appPassword) return;
    if (loadedDateRef.current === today) return;
    loadDateData();
  }, [activeDateReady, today]);

  useEffect(() => {
    setBackfill((current) => ({ ...current, date: today }));
    setCommandMessage('');
    setBackfillMessage('');
  }, [today]);

  function unlockApp(event?: React.FormEvent) {
    event?.preventDefault();
    const password = unlockPassword.trim();
    if (!password) {
      setError('Enter the app password to unlock Command Card.');
      return;
    }
    if (!isHeaderSafe(password)) {
      localStorage.removeItem('command-card-password');
      setAppPassword('');
      setUnlockPassword('');
      setSettingsDraft((current) => ({ ...current, appPassword: '' }));
      setError('That password has unsupported characters. Type the app password directly.');
      return;
    }
    localStorage.setItem('command-card-password', password);
    setAppPassword(password);
    setSettingsDraft((current) => ({ ...current, appPassword: password }));
    setError('');
  }

  useEffect(() => {
    if (!checkin) return;
    setSetup((current) => ({
      ...current,
      sleep_quality: checkin.sleep_quality,
      soreness: checkin.soreness,
      work_pressure: checkin.work_pressure,
    }));
  }, [checkin?.id]);

  useEffect(() => {
    const titles = events.map((event) => event.title.toLowerCase()).join(' ');
    const hasChinese = titles.includes('chinese');
    const hasSocial = /social|friends|dinner|party|hangout|date/.test(titles);
    if (titles.includes('bjj') && titles.includes('lifting')) {
      setSetup((current) => ({ ...current, training: 'both' }));
    } else if (titles.includes('bjj')) {
      setSetup((current) => ({ ...current, training: 'bjj' }));
    } else if (titles.includes('lifting')) {
      setSetup((current) => ({ ...current, training: 'lifting' }));
    } else if (titles.includes('train')) {
      setSetup((current) => ({ ...current, training: 'other' }));
    }
    if (hasChinese || hasSocial) {
      setSetup((current) => ({
        ...current,
        chinese_class: hasChinese ? 'yes' : current.chinese_class,
        social_commitment: hasSocial ? 'yes' : current.social_commitment,
      }));
    }
  }, [events.length]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (activeTab !== 'Quiz' || !answerRevealed) return;
      const grades: Grade[] = ['again', 'hard', 'good', 'easy'];
      const index = Number(event.key) - 1;
      if (index >= 0 && index < grades.length) {
        event.preventDefault();
        gradeQuestion(grades[index]);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeTab, answerRevealed, quizIndex, answer, quiz.length]);

  function topicName(topicId?: number | null) {
    return topicId ? topicById.get(topicId)?.name || 'Unmapped' : 'Work';
  }

  function topicCategory(task: Task) {
    return task.topic_id ? topicById.get(task.topic_id)?.category || 'other' : 'work';
  }

  function taskIsAdmin(task: Task) {
    return task.description === 'admin_task' || topicCategory(task) === 'admin';
  }

  function taskIsTraining(task: Task) {
    return topicCategory(task) === 'training';
  }

  function taskIsWork(task: Task) {
    return task.description === 'work_task' || topicCategory(task) === 'professional' || (!task.topic_id && !taskIsAdmin(task));
  }

  function eventCommandKind(event: CalendarEvent) {
    const title = event.title.toLowerCase();
    const tags = event.tags || [];
    if (tags.includes('training') || /bjj|lifting|train/.test(title)) return 'training';
    if (tags.includes('study') || title.includes('chinese')) return 'study';
    if (tags.includes('social') || /social|friends|dinner|party|hangout|date/.test(title)) return 'social';
    return '';
  }

  function eventToCommandItem(event: CalendarEvent): CommandCardItem | null {
    const kind = eventCommandKind(event);
    if (!kind) return null;
    return {
      id: `event-${event.id}`,
      event_id: event.id,
      kind,
      title: event.title,
      detail: formatTime(event.start_at),
    };
  }

  function orderedTasks(nextTasks: Task[]) {
    return nextTasks
      .slice()
      .sort(
        (a, b) =>
          (a.sort_order || 0) - (b.sort_order || 0) ||
          String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
          a.id - b.id,
      );
  }

  function orderedAdminTasks(nextTasks: Task[]) {
    return nextTasks
      .slice()
      .sort(
        (a, b) =>
          taskPriority(b) - taskPriority(a) ||
          (a.sort_order || 0) - (b.sort_order || 0) ||
          String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
          a.id - b.id,
      );
  }

  function todayPlannedTasks(nextTasks: Task[]) {
    return orderedTasks(nextTasks.filter(taskIsOpenForCard));
  }

  function todayPlannedAdminTasks(nextTasks: Task[]) {
    return orderedAdminTasks(nextTasks.filter(taskIsOpenForCard));
  }

  function taskIsOpenForDate(task: Task, dateString: string) {
    if (task.description === 'morning_study') {
      return task.status === 'planned' && task.scheduled_date === dateString;
    }
    if (task.status === 'planned') return !task.scheduled_date || task.scheduled_date <= dateString;
    if (task.status === 'missed') return !task.scheduled_date || task.scheduled_date <= dateString;
    return false;
  }

  function taskIsOpenForCard(task: Task) {
    return taskIsOpenForDate(task, today);
  }

  function upsertTask(nextTask: Task) {
    setTasks((current) =>
      current.some((task) => task.id === nextTask.id)
        ? current.map((task) => (task.id === nextTask.id ? nextTask : task))
        : [...current, nextTask],
    );
  }

  function removeTaskFromState(taskId: number) {
    removeTasksFromState([taskId]);
  }

  function removeTasksFromState(taskIds: number[]) {
    const ids = new Set(taskIds);
    setTasks((current) => current.filter((task) => !ids.has(task.id)));
    setPlan((current) => {
      if (!current?.quiz?.command_items) return current;
      return {
        ...current,
        quiz: {
          ...current.quiz,
          command_items: current.quiz.command_items.filter((item) => !item.task_id || !ids.has(item.task_id)),
        },
      };
    });
  }

  async function setActiveCardDate(nextDate: string) {
    if (!nextDate) return;
    setSaving(true);
    try {
      const saved = await requestJson<ActiveCardDate>('/api/settings/active-card-date', {
        method: 'PATCH',
        body: { date: nextDate },
      });
      localStorage.setItem('command-card-active-date', saved.date);
      setCardDate(saved.date);
      setQuizIndex(0);
      setAnswer('');
      setAnswerRevealed(false);
      setQuizFeedback('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function toggleDdiaChapter(chapter: number) {
    setSelectedDdiaChapters((current) =>
      current.includes(chapter)
        ? current.filter((item) => item !== chapter)
        : [...current, chapter].sort((a, b) => a - b),
    );
  }

  async function saveDdiaChapters(chapters = selectedDdiaChapters) {
    setSaving(true);
    try {
      clearQuizSessionsForDate(today);
      setQuizIndex(0);
      setAnswer('');
      setAnswerRevealed(false);
      setQuizFeedback('');
      const next = await requestJson<DdiaChapterSettings>('/api/settings/ddia-chapters', {
        method: 'PATCH',
        body: { chapters },
      });
      setDdiaSettings(next);
      setSelectedDdiaChapters(next.chapters || []);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveWorkTaskTarget(nextTarget: number) {
    const clamped = Math.max(0, Math.min(6, nextTarget));
    setWorkTaskTarget(clamped);
    setSaving(true);
    try {
      const next = await requestJson<DailySettings>('/api/settings/daily', {
        method: 'PATCH',
        body: { date: today, work_task_target: clamped },
      });
      setDailySettings(next);
      setWorkTaskTarget(next.work_task_target);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function generatePlan() {
    setSaving(true);
    try {
      const nextPlan = await requestJson<Plan>(`/api/plan/generate?date=${today}`, { method: 'POST' });
      setPlan(nextPlan);
      clearQuizSessionsForDate(today);
      const nextQuiz = await requestJson<Question[]>(`/api/quiz/today?date=${today}`);
      const stableQuiz = stableQuizSession(today, selectedDdiaChapters, nextQuiz, nextPlan);
      setQuiz(stableQuiz);
      setQuizIndex(0);
      setAnswer('');
      setAnswerRevealed(false);
      setQuizFeedback('');
      setCommandMessage('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function syncSetupEvent({
    enabled,
    title,
    start,
    end,
    tags,
  }: {
    enabled: boolean;
    title: string;
    start: string;
    end: string;
    tags: string[];
  }) {
    const normalized = title.toLowerCase();
    const matching = events.filter(
      (event) => event.source === 'manual' && event.title.toLowerCase() === normalized,
    );

    if (enabled) {
      if (matching.length) return;
      await requestJson<CalendarEvent>('/api/calendar/events/manual', {
        method: 'POST',
        body: {
          title,
          start_at: `${today}T${start}`,
          end_at: `${today}T${end}`,
          source: 'manual',
          tags,
        },
      });
      return;
    }

    await Promise.all(
      matching.map((event) =>
        requestJson<{ ok: boolean }>(`/api/calendar/events/${event.id}`, { method: 'DELETE' }),
      ),
    );
  }

  async function saveDailySetup() {
    setSaving(true);
    try {
      const savedCheckin = await requestJson<CheckIn>('/api/checkin', {
        method: 'POST',
        body: {
          date: today,
          sleep_quality: setup.sleep_quality,
          soreness: setup.soreness,
          work_pressure: setup.work_pressure,
        },
      });

      await syncSetupEvent({
        enabled: false,
        title: 'BJJ + Lifting',
        start: '18:00:00',
        end: '22:00:00',
        tags: ['training'],
      });
      await syncSetupEvent({
        enabled: setup.training === 'bjj' || setup.training === 'both',
        title: 'BJJ',
        start: '20:30:00',
        end: '22:00:00',
        tags: ['training'],
      });
      await syncSetupEvent({
        enabled: setup.training === 'lifting' || setup.training === 'both',
        title: 'Lifting',
        start: '18:00:00',
        end: '19:00:00',
        tags: ['training'],
      });
      await syncSetupEvent({
        enabled: setup.training === 'other',
        title: 'Training',
        start: '18:00:00',
        end: '19:00:00',
        tags: ['training'],
      });

      await syncSetupEvent({
        enabled: setup.chinese_class === 'yes',
        title: 'Chinese class',
        start: '19:00:00',
        end: '20:00:00',
        tags: ['study'],
      });
      await syncSetupEvent({
        enabled: setup.social_commitment === 'yes',
        title: 'Social commitment',
        start: '19:30:00',
        end: '21:30:00',
        tags: ['social'],
      });

      const nextEvents = await requestJson<CalendarEvent[]>(`/api/calendar/events?date=${today}`);
      setCheckin(savedCheckin);
      setEvents(nextEvents);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function addWorkTask() {
    const title = workTaskTitle.trim();
    if (!title) return;
    const existingTodayWork = todayPlannedTasks(workTasks);

    setSaving(true);
    try {
      const created = await requestJson<Task>('/api/tasks', {
        method: 'POST',
        body: {
          title,
          description: 'work_task',
          energy_cost: 'medium',
          duration_minutes: 45,
          status: 'planned',
          scheduled_date: today,
          sort_order: (existingTodayWork.length + 1) * 1000,
        },
      });
      upsertTask(created);
      setWorkTaskTitle('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function addAdminTask(titleOverride?: string) {
    const title = (titleOverride || adminTaskTitle).trim();
    if (!title) return;
    const existingTodayAdmin = todayPlannedTasks(adminTasks);

    setSaving(true);
    try {
      const created = await requestJson<Task>('/api/tasks', {
        method: 'POST',
        body: {
          title,
          description: 'admin_task',
          topic_id: adminTopic?.id,
          energy_cost: 'low',
          duration_minutes: 20,
          status: 'planned',
          scheduled_date: today,
          sort_order: (existingTodayAdmin.length + 1) * 1000,
          priority_points: adminTaskPriority,
        },
      });
      upsertTask(created);
      setAdminTaskTitle('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateTaskStatus(task: Task, status: TaskStatus) {
    setSaving(true);
    try {
      let updated: Task;
      if (status === 'done') {
        updated = await requestJson<Task>(`/api/tasks/${task.id}/complete`, {
          method: 'POST',
          body: { completed_at: completionTimestampForDate(today) },
        });
      } else if (status === 'missed') {
        updated = await requestJson<Task>(`/api/tasks/${task.id}/miss`, { method: 'POST' });
      } else {
        updated = await requestJson<Task>(`/api/tasks/${task.id}`, { method: 'PATCH', body: { status } });
      }
      upsertTask(updated);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateTaskPriority(task: Task, priority: number) {
    setSaving(true);
    try {
      const updated = await requestJson<Task>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: { priority_points: Math.max(1, Math.min(5, priority)) },
      });
      upsertTask(updated);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteTask(task: Task) {
    const ok = window.confirm(`Delete "${task.title}"?`);
    if (!ok) return;

    setSaving(true);
    try {
      await requestJson<{ ok: boolean }>(`/api/tasks/${task.id}`, { method: 'DELETE' });
      removeTaskFromState(task.id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteOpenWorkTasks() {
    const deletable = todayWorkTasks.filter((task) => Number.isFinite(task.id));
    if (!deletable.length) return;
    const ok = window.confirm(
      `Delete ${deletable.length} open work task${deletable.length === 1 ? '' : 's'} from this card?`,
    );
    if (!ok) return;

    setSaving(true);
    try {
      await Promise.all(
        deletable.map((task) =>
          requestJson<{ ok: boolean }>(`/api/tasks/${task.id}`, { method: 'DELETE' }),
        ),
      );
      removeTasksFromState(deletable.map((task) => task.id));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteOpenAdminTasks() {
    const deletable = todayAdminTasks.filter((task) => Number.isFinite(task.id));
    if (!deletable.length) return;
    const ok = window.confirm(
      `Delete ${deletable.length} open admin task${deletable.length === 1 ? '' : 's'} from this card?`,
    );
    if (!ok) return;

    setSaving(true);
    try {
      await Promise.all(
        deletable.map((task) =>
          requestJson<{ ok: boolean }>(`/api/tasks/${task.id}`, { method: 'DELETE' }),
        ),
      );
      removeTasksFromState(deletable.map((task) => task.id));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function markMainFocus(status: TaskStatus) {
    if (!plan?.main_focus?.topic) return;
    setSaving(true);
    try {
      if (mainActionTask) {
        await updateTaskStatus(mainActionTask, status);
        return;
      }

      const created = await requestJson<Task>('/api/tasks', {
        method: 'POST',
        body: {
          title: `${plan.main_focus.topic} focus block`,
          topic_id: mainTopic?.id,
          energy_cost: 'medium',
          duration_minutes: 45,
          status,
          scheduled_date: today,
          completed_at: status === 'done' ? completionTimestampForDate(today) : null,
        },
      });
      upsertTask(created);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function markMorningStudy(item: CommandCardItem, status: TaskStatus) {
    const study = item.morning_study || {};
    setSaving(true);
    try {
      const created = await requestJson<Task>('/api/tasks', {
        method: 'POST',
        body: {
          title: `${item.title}: ${study.topic || 'Study'}`,
          topic_id: study.topic_id || null,
          description: 'morning_study',
          energy_cost: study.duration_minutes && study.duration_minutes <= 15 ? 'low' : 'medium',
          duration_minutes: study.duration_minutes || 35,
          status,
          scheduled_date: today,
          completed_at: status === 'done' ? completionTimestampForDate(today) : null,
        },
      });
      upsertTask(created);
      setPlan((current) => {
        if (!current?.quiz?.command_items) return current;
        return {
          ...current,
          quiz: {
            ...current.quiz,
            command_items: current.quiz.command_items.map((commandItem) =>
              commandItem.id === item.id
                ? { ...commandItem, detail: `${commandItem.detail} - ${status}` }
                : commandItem,
            ),
          },
        };
      });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function switchMorningStudy() {
    setSaving(true);
    try {
      const result = await requestJson<{ plan: Plan; message: string }>(
        `/api/plan/morning-study/switch?date=${today}`,
        { method: 'POST' },
      );
      setPlan(result.plan);
      setCommandMessage(result.message || 'Morning Study switched.');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveBackfill() {
    if (!backfill.date) return;
    setSaving(true);
    try {
      const result = await requestJson<{ task: Task; created: boolean; updated_existing: boolean }>(
        '/api/backfill/completion',
        {
          method: 'POST',
          body: {
            date: backfill.date,
            topic_id: backfill.topic_id === '' ? null : backfill.topic_id,
            activity_type: backfill.activity_type,
            duration_minutes: backfill.duration_minutes ? Number(backfill.duration_minutes) : null,
            notes: backfill.notes,
          },
        },
      );
      upsertTask(result.task);
      const nextFocusAreas = await requestJson<FocusArea[]>('/api/focus-areas');
      setFocusAreas(nextFocusAreas);
      setBackfillMessage(
        result.updated_existing
          ? 'Backfill saved by completing an existing task.'
          : result.created
            ? 'Backfill saved.'
            : 'That backfill was already saved.',
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function revealAnswer() {
    if (!quiz[quizIndex]) return;
    setAnswerRevealed(true);
  }

  function selectChoiceAnswer(question: Question, choice: Choice) {
    if (answerRevealed) return;
    const selected = choice.label || choice.text;
    setAnswer(selected);
    setAnswerRevealed(true);
    const correct = isAnswerCorrect(question, selected);
    setQuizFeedback(correct ? 'Correct.' : 'Not quite.');
  }

  async function gradeQuestion(grade: Grade) {
    const question = quiz[quizIndex];
    if (!question) return;
    const inferredCorrect = isAnswerCorrect(question, answer);

    setSaving(true);
    try {
      const result = await requestJson<{ llm_feedback?: { feedback?: string } }>('/api/quiz/review', {
        method: 'POST',
        body: {
          question_id: question.id,
          user_answer: answer,
          grade,
          is_correct: inferredCorrect ?? (grade === 'good' || grade === 'easy'),
        },
      });
      setQuizFeedback(result.llm_feedback?.feedback || '');
      moveToNextQuestion();
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function moveToNextQuestion() {
    setAnswer('');
    setAnswerRevealed(false);
    setQuizFeedback('');
    setQuizIndex((current) => Math.min(current + 1, quiz.length));
  }

  async function moveTask(task: Task, direction: 'up' | 'down', scopeTasks: Task[]) {
    const sorted = orderedTasks(scopeTasks);
    const index = sorted.findIndex((item) => item.id === task.id);
    const nextIndex = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || nextIndex < 0 || nextIndex >= sorted.length) return;

    const nextOrder = sorted.slice();
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(nextIndex, 0, moved);

    setSaving(true);
    try {
      await Promise.all(
        nextOrder.map((item, itemIndex) =>
          requestJson<Task>(`/api/tasks/${item.id}`, {
            method: 'PATCH',
            body: { sort_order: (itemIndex + 1) * 1000 },
          }),
        ),
      );
      const orderById = new Map(nextOrder.map((item, index) => [item.id, (index + 1) * 1000]));
      setTasks((current) =>
        current.map((item) =>
          orderById.has(item.id) ? { ...item, sort_order: orderById.get(item.id) || item.sort_order } : item,
        ),
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function extractFacts() {
    const topicId = Number(noteTopicId || topics[0]?.id);
    if (!topicId || !noteText.trim()) return;

    setSaving(true);
    try {
      const source = await requestJson<Source>('/api/sources', {
        method: 'POST',
        body: {
          topic_id: topicId,
          title: noteTitle.trim() || 'Untitled source note',
          source_type: 'note',
          raw_text: noteText.trim(),
        },
      });
      await requestJson<Fact[]>(`/api/sources/${source.id}/extract-facts`, { method: 'POST' });
      setNoteTitle('');
      setNoteText('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function patchFact(fact: Fact, patch: Partial<Fact>) {
    setSaving(true);
    try {
      await requestJson<Fact>(`/api/facts/${fact.id}`, { method: 'PATCH', body: patch });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function reviewFact(fact: Fact, action: 'approve' | 'reject') {
    setSaving(true);
    try {
      await requestJson<Fact>(`/api/facts/${fact.id}/${action}`, { method: 'POST' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function generateQuestions(fact: Fact) {
    setSaving(true);
    try {
      await requestJson<Question[]>(`/api/facts/${fact.id}/generate-questions`, { method: 'POST' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleTarget(target: WeeklyTarget | undefined, topic: Topic | undefined) {
    setSaving(true);
    try {
      if (target) {
        await requestJson<WeeklyTarget>(`/api/weekly-targets/${target.id}`, {
          method: 'PATCH',
          body: { active: !target.active },
        });
      } else if (topic) {
        await requestJson<Topic>(`/api/topics/${topic.id}`, {
          method: 'PATCH',
          body: { active: !topic.active },
        });
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function editTarget(target: WeeklyTarget | undefined, topic: Topic | undefined) {
    if (!topic) return;
    const nextValue = window.prompt('Weekly target value', String(target?.target_value || 1));
    if (!nextValue) return;
    const value = Number(nextValue);
    if (!Number.isFinite(value) || value < 0) return;

    setSaving(true);
    try {
      if (target) {
        await requestJson<WeeklyTarget>(`/api/weekly-targets/${target.id}`, {
          method: 'PATCH',
          body: { target_value: value },
        });
      } else {
        const type = topic.category === 'training' || topic.category === 'language' ? 'sessions' : 'blocks';
        await requestJson<WeeklyTarget>('/api/weekly-targets', {
          method: 'POST',
          body: {
            topic_id: topic.id,
            target_type: type,
            target_value: value,
            current_period_start: weekStart(today),
            active: true,
          },
        });
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function createTopicFromForm() {
    const name = newTopicName.trim();
    if (!name) return;

    setSaving(true);
    try {
      const topic = await requestJson<Topic>('/api/topics', {
        method: 'POST',
        body: {
          name,
          category: newTopicCategory,
          priority_weight: Math.max(1, Math.min(5, Number(newTopicPriority) || 3)),
          active: true,
        },
      });
      await requestJson<FocusArea>(`/api/focus-areas/${topic.id}`, {
        method: 'PATCH',
        body: {
          group: newFocusGroup,
          priority: Math.max(1, Math.min(5, Number(newTopicPriority) || 3)),
          self_rated_weakness: Math.max(1, Math.min(5, Number(newFocusWeakness) || 3)),
          active: true,
        },
      });
      setNewTopicName('');
      setNewFocusGroup('focus');
      setNewFocusWeakness(3);
      setTargetTopicId(topic.id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateFocusAreaRow(area: FocusArea, patch: Partial<FocusArea>) {
    setSaving(true);
    try {
      const updated = await requestJson<FocusArea>(`/api/focus-areas/${area.topic_id}`, {
        method: 'PATCH',
        body: patch,
      });
      setFocusAreas((current) =>
        current.map((item) => (item.topic_id === updated.topic_id ? updated : item)),
      );
      if (patch.priority !== undefined || patch.active !== undefined || patch.name !== undefined) {
        setTopics((current) =>
          current.map((topic) =>
            topic.id === updated.topic_id
              ? {
                  ...topic,
                  name: updated.name,
                  priority_weight: updated.priority,
                  active: updated.active,
                }
              : topic,
          ),
        );
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteFocusArea(area: FocusArea) {
    const ok = window.confirm(`Delete "${area.name}" and its related targets/tasks/quiz data?`);
    if (!ok) return;

    setSaving(true);
    try {
      await requestJson<{ ok: boolean }>(`/api/focus-areas/${area.topic_id}`, { method: 'DELETE' });
      setFocusAreas((current) => current.filter((item) => item.topic_id !== area.topic_id));
      setTopics((current) => current.filter((topic) => topic.id !== area.topic_id));
      await loadData();
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveStartupDeadline() {
    setSaving(true);
    try {
      const saved = await requestJson<StartupDeadline>('/api/settings/startup-deadline', {
        method: 'PATCH',
        body: startupDeadline,
      });
      setStartupDeadline(saved);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveTargetFromForm() {
    const topicId = Number(targetTopicId || topics[0]?.id);
    const value = Math.max(0, Number(targetValue) || 0);
    if (!topicId || !targetType) return;

    setSaving(true);
    try {
      const existing = targets.find((item) => item.topic_id === topicId);
      if (existing) {
        await requestJson<WeeklyTarget>(`/api/weekly-targets/${existing.id}`, {
          method: 'PATCH',
          body: {
            target_type: targetType,
            target_value: value,
            active: true,
          },
        });
      } else {
        await requestJson<WeeklyTarget>('/api/weekly-targets', {
          method: 'POST',
          body: {
            topic_id: topicId,
            target_type: targetType,
            target_value: value,
            current_period_start: weekStart(today),
            active: true,
          },
        });
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  function saveSettings() {
    const nextPassword = settingsDraft.appPassword.trim();
    if (!isHeaderSafe(nextPassword)) {
      setError('That password has unsupported characters. Type the app password directly.');
      return;
    }
    const nextApiBase =
      isProductionFrontend && !isLocalApiUrl(settingsDraft.apiBase)
        ? productionApi
        : isFrontendApiUrl(settingsDraft.apiBase)
          ? defaultApi
          : settingsDraft.apiBase;
    localStorage.setItem('command-card-api-url', nextApiBase);
    localStorage.setItem('command-card-password', nextPassword);
    setApiBase(nextApiBase);
    setAppPassword(nextPassword);
    setUnlockPassword(nextPassword);
    setSettingsDraft({ apiBase: nextApiBase, appPassword: nextPassword });
  }

  const quizMix = useMemo(() => {
    const counts = new Map<string, number>();
    quiz.forEach((question) => {
      const name = topicName(question.topic_id);
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    return Array.from(counts.entries());
  }, [quiz, topics]);

  const workTasks = tasks.filter(taskIsWork);
  const adminTasks = tasks.filter(taskIsAdmin);
  const trainingTasks = tasks.filter(taskIsTraining);
  const todayWorkTasks = todayPlannedTasks(workTasks);
  const todayAdminTasks = todayPlannedAdminTasks(adminTasks);
  const plannedQuizMix = plan?.quiz?.topics ? Object.entries(plan.quiz.topics) : [];
  const quizTargetText = quizMix.length
    ? quizMix.map(([name, count]) => `${name} ${count}`).join(', ')
    : plannedQuizMix.length
      ? plannedQuizMix.map(([name, count]) => `${name} ${count}`).join(', ')
      : 'Adaptive daily queue';
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const planCommandItems = (plan?.quiz?.command_items || [])
    .map((item) => {
      const task = item.task_id ? taskById.get(item.task_id) : undefined;
      const statusDetail =
        task && task.status !== 'planned'
          ? `${topicName(task.topic_id)} - ${task.status}`
          : undefined;
      return {
        ...item,
        detail: item.id === 'quiz' ? quizTargetText : statusDetail || item.detail,
        task,
        focusAction: Boolean(item.focus_action),
        morningStudyAction: Boolean(item.morning_study_action),
      };
    })
    .filter((item) => !item.task_id || item.task);
  const representedEventKeys = new Set(
    planCommandItems
      .filter((item) => ['training', 'study', 'social'].includes(item.kind))
      .map((item) => `${item.kind}:${item.title.toLowerCase()}`),
  );
  const missingEventItems = events
    .map(eventToCommandItem)
    .filter((item): item is CommandCardItem => Boolean(item))
    .filter((item) => !representedEventKeys.has(`${item.kind}:${item.title.toLowerCase()}`))
    .sort((a, b) => {
      const order: Record<string, number> = { study: 1, training: 2, social: 3 };
      return (order[a.kind] || 9) - (order[b.kind] || 9) || a.title.localeCompare(b.title);
    });
  const commandItems = [...planCommandItems, ...missingEventItems];
  const missedOrRecent = tasks
    .filter((task) => task.status === 'missed' || task.status === 'skipped' || task.scheduled_date === today)
    .slice()
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const topicBuckets = categoryOrder
    .map((bucket) => ({
      ...bucket,
      topics: topics
        .filter((topic) => topic.category === bucket.key)
        .slice()
        .sort((a, b) => b.priority_weight - a.priority_weight || a.name.localeCompare(b.name)),
    }))
    .filter((bucket) => bucket.topics.length);

  function renderToday() {
    const isSunday = new Date(`${today}T12:00:00`).getDay() === 0;
    return (
      <div className="page-stack">
        <Card tone="hero" className="command-card">
          <div className="command-topline">
            <div>
              <p className="eyebrow">Daily Command Card</p>
              <h2>{formatDate(today)}</h2>
            </div>
            <div className="badge-row">
              <Badge tone="accent">{titleCase(plan?.day_type || 'not generated')}</Badge>
              <Badge tone={setup.sleep_quality === 'bad' ? 'danger' : setup.sleep_quality === 'good' ? 'good' : 'warning'}>
                Sleep {setup.sleep_quality}
              </Badge>
              <Badge tone={setup.soreness === 'high' ? 'warning' : 'neutral'}>Soreness {setup.soreness}</Badge>
              <Badge tone={setup.work_pressure === 'high' ? 'warning' : 'neutral'}>Work {setup.work_pressure}</Badge>
            </div>
          </div>

          <div className="daily-order-header">
            <span className="focus-label">Do in order</span>
            <p>Mental work first. Admin, lifting, and social stuff later.</p>
          </div>
          {commandMessage ? <p className="success-note">{commandMessage}</p> : null}

          {commandItems.length ? (
            <ol className="daily-order-list">
              {commandItems.map((item) => (
                <li key={item.id} className={`daily-order-item item-${item.kind}`}>
                  <span className="order-number" />
                  <div>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                  {item.task || item.focusAction || item.morningStudyAction ? (
                    <div className="daily-order-actions">
                      <Button
                        size="sm"
                        onClick={() =>
                          item.task
                            ? updateTaskStatus(item.task, 'done')
                            : item.morningStudyAction
                              ? markMorningStudy(item, 'done')
                              : markMainFocus('done')
                        }
                        disabled={saving}
                      >
                        Done
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          item.task
                            ? updateTaskStatus(item.task, 'missed')
                            : item.morningStudyAction
                              ? markMorningStudy(item, 'missed')
                              : markMainFocus('missed')
                        }
                        disabled={saving}
                      >
                        Missed
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          item.task
                            ? updateTaskStatus(item.task, 'skipped')
                            : item.morningStudyAction
                              ? markMorningStudy(item, 'skipped')
                              : markMainFocus('skipped')
                        }
                        disabled={saving}
                      >
                        Skip
                      </Button>
                      {item.morningStudyAction ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={switchMorningStudy}
                          disabled={saving}
                        >
                          Switch topic
                        </Button>
                      ) : null}
                      {item.task ? (
                        <IconButton
                          label="Delete task"
                          onClick={() => deleteTask(item.task)}
                          disabled={saving}
                        >
                          <TrashIcon />
                        </IconButton>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState>No tasks picked yet. Add work/admin items or generate today's plan.</EmptyState>
          )}

          {plan?.avoid?.length ? <p className="avoid-line">Avoid: {plan.avoid.join(', ')}</p> : null}

          <div className="command-footer">
            <Button variant="primary" onClick={generatePlan} disabled={saving}>
              Generate today's plan
            </Button>
            <div className="card-date-control">
              <label htmlFor="card-date">Card date</label>
              <input
                id="card-date"
                type="date"
                value={today}
                onChange={(event) => setActiveCardDate(event.target.value)}
              />
              {today !== actualToday ? (
                <Button size="sm" onClick={() => setActiveCardDate(localDateString())} disabled={saving}>
                  Reset to today
                </Button>
              ) : null}
            </div>
            {loading ? <span className="muted">Refreshing...</span> : null}
          </div>
        </Card>

        {isSunday ? (
          <Card tone="muted" className="weekly-review-banner">
            <SectionHeader eyebrow="Weekly Review" title="Available when you have a minute" />
            <p className="muted">
              Update weakness ratings, clean up duplicate admin tasks, and decide whether a startup deliverable matters next week.
            </p>
          </Card>
        ) : null}

        <div className="two-column">
          <Card>
            <SectionHeader eyebrow="Setup" title="Daily setup" />
            <div className="setup-block">
              <label>Sleep</label>
              <SegmentedControl
                value={setup.sleep_quality}
                options={[
                  { value: 'bad', label: 'Bad' },
                  { value: 'meh', label: 'Meh' },
                  { value: 'good', label: 'Good' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, sleep_quality: value }))}
              />
            </div>
            <div className="setup-block">
              <label>Soreness</label>
              <SegmentedControl
                value={setup.soreness}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, soreness: value }))}
              />
            </div>
            <div className="setup-block">
              <label>Work pressure</label>
              <SegmentedControl
                value={setup.work_pressure}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, work_pressure: value }))}
              />
            </div>
            <div className="setup-block">
              <label>Training today</label>
              <SegmentedControl
                value={setup.training}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'bjj', label: 'BJJ' },
                  { value: 'lifting', label: 'Lifting' },
                  { value: 'both', label: 'Both' },
                  { value: 'other', label: 'Other' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, training: value }))}
              />
            </div>
            <div className="setup-block">
              <label>Chinese class today</label>
              <SegmentedControl
                value={setup.chinese_class}
                options={[
                  { value: 'no', label: 'No' },
                  { value: 'yes', label: 'Yes' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, chinese_class: value }))}
              />
            </div>
            <div className="setup-block">
              <label>Social commitment today</label>
              <SegmentedControl
                value={setup.social_commitment}
                options={[
                  { value: 'no', label: 'No' },
                  { value: 'yes', label: 'Yes' },
                ]}
                onChange={(value) => setSetup((current) => ({ ...current, social_commitment: value }))}
              />
            </div>
            <Button variant="primary" onClick={saveDailySetup} disabled={saving}>
              Save setup
            </Button>
          </Card>

          <Card>
            <SectionHeader
              eyebrow="Work"
              title="Work tasks"
              action={
                <Button
                  size="sm"
                  variant="danger"
                  onClick={deleteOpenWorkTasks}
                  disabled={saving || !todayWorkTasks.length}
                >
                  Delete all work
                </Button>
              }
            />
            <label className="field-label" htmlFor="work-task">
              Add a concrete work task for today
            </label>
            <div className="inline-form">
              <input
                id="work-task"
                value={workTaskTitle}
                onChange={(event) => setWorkTaskTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addWorkTask();
                }}
                placeholder="Write the concrete work win"
              />
              <Button variant="primary" onClick={addWorkTask} disabled={saving || !workTaskTitle.trim()}>
                Add
              </Button>
            </div>
            <TaskPreviewList
              tasks={todayWorkTasks}
              topicName={topicName}
              selectedCount={todayWorkTasks.length}
              mode="priority"
              onMove={(task, direction) => moveTask(task, direction, todayWorkTasks)}
              onDelete={deleteTask}
            />
          </Card>
        </div>

        <div className="two-column">
          <Card>
            <SectionHeader
              eyebrow="Support"
              title="Admin / Life support"
              action={
                <Button
                  size="sm"
                  variant="danger"
                  onClick={deleteOpenAdminTasks}
                  disabled={saving || !todayAdminTasks.length}
                >
                  Delete open admin
                </Button>
              }
            />
            <div className="inline-form">
              <input
                value={adminTaskTitle}
                onChange={(event) => setAdminTaskTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addAdminTask();
                }}
                placeholder="Laundry, bills, texts, email"
              />
              <Button variant="primary" onClick={() => addAdminTask()} disabled={saving || !adminTaskTitle.trim()}>
                Add
              </Button>
            </div>
            <div className="admin-priority-create">
              <span className="mini-label">Priority</span>
              <PriorityPoints value={adminTaskPriority} onChange={setAdminTaskPriority} />
            </div>
            <div className="quick-chips">
              {['Laundry', 'Bills', 'Texts', 'Email', 'Meal prep'].map((example) => (
                <button key={example} type="button" onClick={() => addAdminTask(example)}>
                  {example}
                </button>
              ))}
            </div>
            <TaskPreviewList
              tasks={todayAdminTasks}
              topicName={topicName}
              selectedCount={todayAdminTasks.length}
              mode="points-status"
              onPriority={updateTaskPriority}
              onStatus={updateTaskStatus}
              onDelete={deleteTask}
            />
          </Card>
          <Card>
            <SectionHeader eyebrow="Backfill" title="Completed earlier" />
            <div className="backfill-grid">
              <label>
                Date
                <input
                  type="date"
                  value={backfill.date}
                  onChange={(event) =>
                    setBackfill((current) => ({ ...current, date: event.target.value }))
                  }
                />
              </label>
              <label>
                Focus area
                <select
                  value={backfill.topic_id}
                  onChange={(event) =>
                    setBackfill((current) => ({
                      ...current,
                      topic_id: event.target.value ? Number(event.target.value) : '',
                    }))
                  }
                >
                  <option value="">Choose topic</option>
                  {topics
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {topic.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Activity
                <select
                  value={backfill.activity_type}
                  onChange={(event) =>
                    setBackfill((current) => ({ ...current, activity_type: event.target.value }))
                  }
                >
                  {backfillActivityTypes.map((activity) => (
                    <option key={activity} value={activity}>
                      {activity}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Minutes
                <input
                  type="number"
                  min="1"
                  max="480"
                  value={backfill.duration_minutes}
                  onChange={(event) =>
                    setBackfill((current) => ({ ...current, duration_minutes: event.target.value }))
                  }
                />
              </label>
            </div>
            <label>
              Notes
              <input
                value={backfill.notes}
                onChange={(event) =>
                  setBackfill((current) => ({ ...current, notes: event.target.value }))
                }
                placeholder="Optional context"
              />
            </label>
            <div className="button-row">
              <Button
                variant="primary"
                onClick={saveBackfill}
                disabled={saving || !backfill.date || backfill.topic_id === ''}
              >
                Save backfill
              </Button>
              {backfillMessage ? <span className="success-note inline">{backfillMessage}</span> : null}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  function renderQuiz() {
    const question = quiz[quizIndex];
    const fact = question ? factById.get(question.fact_id) : undefined;
    const source = fact ? sourceById.get(fact.source_id) : undefined;
    const topic = question ? topicById.get(question.topic_id) : undefined;
    const choices = getChoices(question);
    const displayMode = getDisplayMode(question);
    const revealOnly = displayMode === 'reveal_only';
    const metadata = question?.metadata_json || {};
    const vocabBreakdown = Array.isArray(metadata.vocab_breakdown) ? metadata.vocab_breakdown : [];
    const grammarBreakdown = Array.isArray(metadata.grammar_breakdown) ? metadata.grammar_breakdown : [];
    const selectedCorrect = question && answerRevealed ? isAnswerCorrect(question, answer) : null;
    const sourceCitation = getSourceCitation(question) || source?.source_ref || '';
    const complete = quiz.length > 0 && quizIndex >= quiz.length;
    const plannedCount = plan?.quiz?.count || quiz.length;
    const plannedLabel = plan?.quiz?.label || `${plannedCount || 'Adaptive'} questions, Chinese-biased`;

    return (
      <div className="page-stack narrow">
        <Card>
          <SectionHeader
            eyebrow="Daily queue"
            title={`Today's quiz: ${plannedCount || 0} questions`}
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setQuizIndex(0);
                  setAnswer('');
                  setAnswerRevealed(false);
                  setQuizFeedback('');
                }}
              >
                Restart
              </Button>
            }
          />
          <p className="muted">{plannedLabel}</p>
          <div className="quiz-summary">
            <div className="topic-mix">
              {quizMix.length ? (
                quizMix.map(([name, count]) => (
                  <Badge key={name} tone="neutral">
                    {name} {count}
                  </Badge>
                ))
              ) : (
                plannedQuizMix.map(([name, count]) => (
                  <Badge key={name} tone="neutral">
                    {name} {count}
                  </Badge>
                ))
              )}
            </div>
            <DdiaChapterSelector
              available={ddiaSettings.available_chapters}
              selected={selectedDdiaChapters}
              onToggle={toggleDdiaChapter}
              onSave={() => saveDdiaChapters()}
              onClear={() => saveDdiaChapters([])}
              saving={saving}
              compact
            />
          </div>
        </Card>
        <Card>
          <SectionHeader eyebrow="Focused review" title="Quiz session" />
          {quiz.length ? (
            <>
              <div className="quiz-progress">
                <span>{complete ? 'Session complete' : `Question ${quizIndex + 1} of ${quiz.length}`}</span>
                <ProgressBar value={complete ? 100 : ((quizIndex + 1) / quiz.length) * 100} />
              </div>

              {question && !complete ? (
                <>
                  <div className="badge-row quiz-meta">
                    <Badge tone="accent">{topic?.name || 'Topic'}</Badge>
                    <Badge tone={displayMode === 'reveal_only' ? 'warning' : 'neutral'}>{answerTypeLabel(question)}</Badge>
                    {fact?.tags?.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                    {source?.title ? <Badge>{source.title}</Badge> : null}
                  </div>

                  <div className="prompt-card">
                    <p>{question.prompt}</p>
                  </div>

                  {(metadata.context_zh || metadata.context_pinyin) ? (
                    <div className="mandarin-context">
                      {metadata.context_zh ? <p className="context-zh">{metadata.context_zh}</p> : null}
                      {metadata.context_pinyin ? <p className="context-pinyin">{metadata.context_pinyin}</p> : null}
                    </div>
                  ) : null}

                  {choices.length && !revealOnly ? (
                    <div className="choice-list" role="radiogroup" aria-label="Answer choices">
                      {choices.map((choice) => {
                        const selected =
                          normalizedAnswer(answer) === normalizedAnswer(choice.label) ||
                          normalizedAnswer(answer) === normalizedAnswer(choice.text) ||
                          normalizedAnswer(answer) === normalizedAnswer(`${choice.label}. ${choice.text}`);
                        const isCorrect = question.correct_choice
                          ? normalizedAnswer(choice.label) === normalizedAnswer(question.correct_choice)
                          : normalizedAnswer(choice.text) === normalizedAnswer(question.correct_answer);
                        return (
                          <button
                            key={`${choice.label}-${choice.text}`}
                            type="button"
                            className={[
                              'choice',
                              selected ? 'selected' : '',
                              answerRevealed && isCorrect ? 'correct' : '',
                              answerRevealed && selected && !isCorrect ? 'incorrect' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            onClick={() => selectChoiceAnswer(question, choice)}
                            disabled={answerRevealed}
                            role="radio"
                            aria-checked={selected}
                          >
                            <span>{choice.label}</span>
                            <strong>{choice.text}</strong>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="reveal-only-panel">
                      <p>This legacy card has no saved options. Reveal it, then self-grade.</p>
                    </div>
                  )}

                  <div className="button-row">
                    {revealOnly ? (
                      <Button variant="primary" onClick={revealAnswer} disabled={answerRevealed}>
                        Reveal
                      </Button>
                    ) : null}
                    <Button variant="ghost" onClick={moveToNextQuestion}>
                      Skip
                    </Button>
                  </div>

                  {answerRevealed ? (
                    <div className="answer-panel">
                      {selectedCorrect !== null ? (
                        <div className={selectedCorrect ? 'answer-result correct' : 'answer-result incorrect'}>
                          <span>{selectedCorrect ? 'Correct' : 'Not quite'}</span>
                        </div>
                      ) : null}
                      {answer ? (
                        <div>
                          <span className="mini-label">Selected answer</span>
                          <p>{answer}</p>
                        </div>
                      ) : null}
                      <div>
                        <span className="mini-label">Correct answer</span>
                        <p>{correctAnswerText(question)}</p>
                      </div>
                      <div>
                        <span className="mini-label">Explanation</span>
                        <p>{question.explanation || fact?.explanation || 'No explanation saved.'}</p>
                      </div>
                      {sourceCitation ? (
                        <div>
                          <span className="mini-label">Source</span>
                          <p className="source-ref">{sourceCitation}</p>
                        </div>
                      ) : null}
                      <div>
                        <span className="mini-label">Why this appeared</span>
                        <p>
                          {topic?.name === plan?.main_focus?.topic
                            ? 'Current focus bonus.'
                            : 'Selected by due date, weakness, importance, and review rotation.'}
                        </p>
                      </div>
                      {vocabBreakdown.length ? (
                        <div className="breakdown-section">
                          <span className="mini-label">Vocab breakdown</span>
                          <div className="vocab-list">
                            {vocabBreakdown.map((item: any, index: number) => (
                              <div key={`${item.zh || item.english || index}`} className="vocab-item">
                                <p>
                                  <strong>{item.zh}</strong>
                                  {item.pinyin ? <span>{item.pinyin}</span> : null}
                                  {item.english ? <em>{item.english}</em> : null}
                                </p>
                                {item.note ? <small>{item.note}</small> : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {grammarBreakdown.length ? (
                        <div className="breakdown-section">
                          <span className="mini-label">Grammar breakdown</span>
                          <div className="grammar-list">
                            {grammarBreakdown.map((item: any, index: number) => (
                              <div key={`${item.pattern || index}`} className="grammar-item">
                                {item.pattern ? <p><strong>Pattern:</strong> {item.pattern}</p> : null}
                                {item.meaning ? <p><strong>Meaning:</strong> {item.meaning}</p> : null}
                                {(item.example_zh || item.example_pinyin || item.example_english) ? (
                                  <p className="grammar-example">
                                    {[item.example_zh, item.example_pinyin, item.example_english].filter(Boolean).join(' / ')}
                                  </p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {quizFeedback ? <p className="muted">{quizFeedback}</p> : null}
                      <div className="grade-grid">
                        {(['again', 'hard', 'good', 'easy'] as Grade[]).map((grade, index) => (
                          <Button key={grade} onClick={() => gradeQuestion(grade)} disabled={saving}>
                            {index + 1}. {titleCase(grade)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <EmptyState>
                  Review complete. Start another session after the planner selects the next set.
                </EmptyState>
              )}
            </>
          ) : (
            <EmptyState>No quiz cards selected yet. Generate today's plan or add approved facts.</EmptyState>
          )}
        </Card>
      </div>
    );
  }

  function renderTasks() {
    return (
      <div className="page-stack">
        <div className="two-column">
          <Card>
            <SectionHeader
              eyebrow="Work"
              title="Work tasks"
            />
            <div className="inline-form">
              <input
                value={workTaskTitle}
                onChange={(event) => setWorkTaskTitle(event.target.value)}
                placeholder="Add the next work task"
              />
              <Button variant="primary" onClick={addWorkTask} disabled={saving || !workTaskTitle.trim()}>
                Add
              </Button>
            </div>
            <TaskList
              tasks={orderedTasks(workTasks)}
              topicName={topicName}
              selectedCount={todayWorkTasks.length}
              mode="priority"
              onMove={(task, direction) => moveTask(task, direction, orderedTasks(workTasks))}
              onDelete={deleteTask}
              empty="No work tasks yet."
            />
          </Card>

          <Card>
            <SectionHeader
              eyebrow="Admin"
              title="Admin tasks"
              action={
                <Button
                  size="sm"
                  variant="danger"
                  onClick={deleteOpenAdminTasks}
                  disabled={saving || !todayAdminTasks.length}
                >
                  Delete open admin
                </Button>
              }
            />
            <div className="inline-form">
              <input
                value={adminTaskTitle}
                onChange={(event) => setAdminTaskTitle(event.target.value)}
                placeholder="Add admin or life task"
              />
              <Button variant="primary" onClick={() => addAdminTask()} disabled={saving || !adminTaskTitle.trim()}>
                Add
              </Button>
            </div>
            <div className="admin-priority-create">
              <span className="mini-label">Priority</span>
              <PriorityPoints value={adminTaskPriority} onChange={setAdminTaskPriority} />
            </div>
            <TaskList
              tasks={orderedAdminTasks(adminTasks)}
              topicName={topicName}
              selectedCount={todayAdminTasks.length}
              mode="points-status"
              onPriority={updateTaskPriority}
              onStatus={updateTaskStatus}
              onDelete={deleteTask}
              empty="No admin items yet. Add bills, laundry, texts, or email."
            />
          </Card>
        </div>

        <div className="two-column">
          <Card>
            <SectionHeader eyebrow="Training" title="Training logs" />
            {events.length || trainingTasks.length ? (
              <div className="compact-list">
                {events.map((event) => (
                  <div className="list-item" key={`event-${event.id}`}>
                    <div>
                      <strong>{event.title}</strong>
                      <span>{new Date(event.start_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                    </div>
                    <Badge>{event.source}</Badge>
                  </div>
                ))}
                {trainingTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    topicName={topicName}
                    mode="status"
                    onStatus={updateTaskStatus}
                    onDelete={deleteTask}
                  />
                ))}
              </div>
            ) : (
              <EmptyState>No training logged today.</EmptyState>
            )}
          </Card>

          <Card>
            <SectionHeader eyebrow="Recent" title="Missed / recent tasks" />
            <TaskList
              tasks={missedOrRecent}
              topicName={topicName}
              selectedCount={0}
              mode="status"
              onStatus={updateTaskStatus}
              onDelete={deleteTask}
              empty="No recent or missed tasks."
            />
          </Card>
        </div>
      </div>
    );
  }

  function renderFocusAreas() {
    return (
      <div className="page-stack">
        <div className="two-column">
          <Card>
            <SectionHeader eyebrow="New" title="Add Focus Area" />
            <div className="form-grid">
              <label>
                Name
                <input
                  value={newTopicName}
                  onChange={(event) => setNewTopicName(event.target.value)}
                  placeholder="Concurrency, Spanish, useful reading"
                />
              </label>
              <label>
                Group
                <select
                  value={newFocusGroup}
                  onChange={(event) => setNewFocusGroup(event.target.value as FocusArea['group'])}
                >
                  {focusGroups.map((group) => (
                    <option key={group.key} value={group.key}>
                      {group.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select value={newTopicCategory} onChange={(event) => setNewTopicCategory(event.target.value)}>
                  {categoryOrder.map((category) => (
                    <option key={category.key} value={category.key}>
                      {category.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={newTopicPriority}
                  onChange={(event) => setNewTopicPriority(Number(event.target.value))}
                />
              </label>
              <label>
                Self-rated weakness
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={newFocusWeakness}
                  onChange={(event) => setNewFocusWeakness(Number(event.target.value))}
                />
              </label>
            </div>
            <Button variant="primary" onClick={createTopicFromForm} disabled={saving || !newTopicName.trim()}>
              Add Focus Area
            </Button>
          </Card>

          <Card>
            <SectionHeader eyebrow="How this works" title="No quota treadmill" />
            <div className="settings-list">
              <div>
                <strong>Priority</strong>
                <span>How important this area is right now.</span>
              </div>
              <div>
                <strong>Weakness</strong>
                <span>Your self-rating, blended with quiz performance when cards exist.</span>
              </div>
              <div>
                <strong>Attention</strong>
                <span>Raised when an area is stale or weak, without turning it into guilt math.</span>
              </div>
            </div>
          </Card>
        </div>

        {focusGroups.map((group) => {
          const rows = focusAreas.filter((area) => area.group === group.key);
          if (!rows.length) return null;
          return (
            <Card key={group.key}>
              <SectionHeader title={group.title} />
              <div className="focus-area-grid">
                {rows.map((area) => (
                  <div className={area.needs_attention ? 'focus-area-card needs-attention' : 'focus-area-card'} key={area.topic_id}>
                    <div className="target-top">
                      <div>
                        <strong>{area.name}</strong>
                        <span>{displayCategory(area.category)} / {focusGroupTitle(area.group)}</span>
                      </div>
                      <Badge tone={area.active ? 'good' : 'neutral'}>{area.active ? 'Active' : 'Paused'}</Badge>
                    </div>
                    <div className="focus-metrics">
                      <span>Last touched: {lastTouchedText(area)}</span>
                      <span>Momentum: {titleCase(area.momentum)}</span>
                      <span>Quiz weakness: {area.quiz_weakness ? `${area.quiz_weakness}/5` : 'No quiz signal yet'}</span>
                      {area.needs_attention ? <Badge tone="warning">Needs attention</Badge> : <Badge tone="good">Steady</Badge>}
                    </div>
                    <div className="focus-edit-grid">
                      <label>
                        Group
                        <select
                          value={area.group}
                          onChange={(event) =>
                            updateFocusAreaRow(area, { group: event.target.value as FocusArea['group'] })
                          }
                        >
                          {focusGroups.map((option) => (
                            <option key={option.key} value={option.key}>
                              {option.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div>
                        <span className="mini-label">Priority</span>
                        <PriorityPoints
                          value={area.priority}
                          onChange={(priority) => updateFocusAreaRow(area, { priority })}
                          compact
                        />
                      </div>
                      <div>
                        <span className="mini-label">Weakness</span>
                        <PriorityPoints
                          value={area.self_rated_weakness}
                          onChange={(self_rated_weakness) => updateFocusAreaRow(area, { self_rated_weakness })}
                          compact
                        />
                      </div>
                    </div>
                    <div className="focus-card-actions">
                      <Button
                        size="sm"
                        variant={area.active ? 'ghost' : 'primary'}
                        onClick={() => updateFocusAreaRow(area, { active: !area.active })}
                        disabled={saving}
                      >
                        {area.active ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => deleteFocusArea(area)}
                        disabled={saving}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
    );
  }

  function renderNotes() {
    return (
      <div className="page-stack">
        <Card>
          <SectionHeader eyebrow="Step 1" title="Add source note" />
          <div className="notes-grid">
            <label>
              Topic
              <select
                value={noteTopicId}
                onChange={(event) => setNoteTopicId(event.target.value ? Number(event.target.value) : '')}
              >
                <option value="">Choose topic</option>
                {topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Source title
              <input
                value={noteTitle}
                onChange={(event) => setNoteTitle(event.target.value)}
                placeholder="Book chapter, lesson, roll notes"
              />
            </label>
          </div>
          <label className="field-label" htmlFor="source-note">
            Paste a source-backed note
          </label>
          <textarea
            id="source-note"
            className="source-note"
            value={noteText}
            onChange={(event) => setNoteText(event.target.value)}
            placeholder="Paste notes with facts worth remembering. Each line can become a candidate fact."
          />
          <Button variant="primary" onClick={extractFacts} disabled={saving || !noteText.trim() || !noteTopicId}>
            Extract candidate facts
          </Button>
        </Card>

        <Card>
          <SectionHeader eyebrow="Step 2" title="Review extracted facts" />
          {facts.length ? (
            <div className="fact-grid">
              {facts.map((fact) => (
                <FactCard
                  key={fact.id}
                  fact={fact}
                  topic={topicById.get(fact.topic_id)}
                  source={sourceById.get(fact.source_id)}
                  onApprove={() => reviewFact(fact, 'approve')}
                  onReject={() => reviewFact(fact, 'reject')}
                  onEdit={() => {
                    const next = window.prompt('Edit fact text', fact.fact_text);
                    if (next && next !== fact.fact_text) patchFact(fact, { fact_text: next });
                  }}
                />
              ))}
            </div>
          ) : (
            <EmptyState>No facts waiting. Paste a note to create source-backed quiz material.</EmptyState>
          )}
        </Card>

        <Card>
          <SectionHeader eyebrow="Step 3" title="Generate questions from approved facts" />
          {approvedFacts.length ? (
            <div className="fact-grid">
              {approvedFacts.slice(0, 8).map((fact) => (
                <FactCard
                  key={fact.id}
                  fact={fact}
                  topic={topicById.get(fact.topic_id)}
                  source={sourceById.get(fact.source_id)}
                  onGenerate={() => generateQuestions(fact)}
                />
              ))}
            </div>
          ) : (
            <EmptyState>Approved facts will appear here after review.</EmptyState>
          )}
        </Card>
      </div>
    );
  }

  function renderSettings() {
    return (
      <div className="page-stack narrow">
        <Card>
          <SectionHeader eyebrow="Connection" title="API settings" />
          <label>
            API URL
            <input
              value={settingsDraft.apiBase}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, apiBase: event.target.value }))}
            />
          </label>
          <label>
            App password
            <input
              type="password"
              value={settingsDraft.appPassword}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, appPassword: event.target.value }))}
              placeholder="x-app-password"
            />
          </label>
          <p className="muted">
            OpenAI API keys stay server-side in the backend environment. This browser only stores the local app
            password used for API requests.
          </p>
          <div className="button-row">
            <Button variant="primary" onClick={saveSettings}>
              Save settings
            </Button>
            <Button onClick={loadData}>Test connection</Button>
          </div>
        </Card>

        <Card>
          <SectionHeader eyebrow="Planner" title="Daily defaults" />
          <div className="settings-list">
            <div>
              <strong>Quiz size</strong>
              <span>Adaptive: rough days get 5, normal days get 10, high-capacity days get 20.</span>
            </div>
            <div>
              <strong>DDIA chapter filter</strong>
              <span>
                {selectedDdiaChapters.length
                  ? `Testing chapters ${selectedDdiaChapters.join(', ')}`
                  : 'All imported DDIA chapters are eligible.'}{' '}
                Change this on the Quiz tab.
              </span>
            </div>
            <div>
              <strong>Debug</strong>
              <span>{apiBase}</span>
            </div>
          </div>
          <Button onClick={generatePlan} disabled={saving}>
            Regenerate plan
          </Button>
        </Card>

        <Card>
          <SectionHeader eyebrow="Startup" title="Deadline exception" />
          <div className="setup-block">
            <label>Startup deadline active</label>
            <SegmentedControl
              value={startupDeadline.active ? 'yes' : 'no'}
              options={[
                { value: 'no', label: 'No' },
                { value: 'yes', label: 'Yes' },
              ]}
              onChange={(value) => setStartupDeadline((current) => ({ ...current, active: value === 'yes' }))}
            />
          </div>
          <label>
            Deliverable
            <input
              value={startupDeadline.deliverable}
              onChange={(event) =>
                setStartupDeadline((current) => ({ ...current, deliverable: event.target.value }))
              }
              placeholder="Demo, memo, launch slice"
            />
          </label>
          <label>
            Due date
            <input
              type="date"
              value={startupDeadline.due_date || ''}
              onChange={(event) =>
                setStartupDeadline((current) => ({ ...current, due_date: event.target.value || null }))
              }
            />
          </label>
          <p className="muted">
            Startup only competes for Morning Study when this is active.
          </p>
          <Button variant="primary" onClick={saveStartupDeadline} disabled={saving}>
            Save startup settings
          </Button>
        </Card>
      </div>
    );
  }

  if (!appPassword) {
    return (
      <div className="auth-shell">
        <Card className="auth-card">
          <div className="brand-block">
            <h1>Command Card</h1>
            <p>One useful day, not a second job.</p>
          </div>
          {error ? (
            <div className="notice" role="alert">
              {error}
            </div>
          ) : null}
          <form className="unlock-form" onSubmit={unlockApp}>
            <label>
              App password
              <input
                type="password"
                value={unlockPassword}
                onChange={(event) => setUnlockPassword(event.target.value)}
                placeholder="Enter password"
                autoFocus
              />
            </label>
            <Button variant="primary" type="submit" disabled={!unlockPassword.trim()}>
              Unlock
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-block">
          <h1>Command Card</h1>
          <p>One useful day, not a second job.</p>
        </div>
        <nav className="tabs" aria-label="Main navigation">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className={activeTab === tab ? 'tab active' : 'tab'}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>
      </header>

      {error ? (
        <div className="notice" role="alert">
          {error}
        </div>
      ) : null}

      <main>
        {activeTab === 'Today' ? renderToday() : null}
        {activeTab === 'Quiz' ? renderQuiz() : null}
        {activeTab === 'Tasks' ? renderTasks() : null}
        {activeTab === 'Focus Areas' ? renderFocusAreas() : null}
        {activeTab === 'Settings' ? renderSettings() : null}
      </main>
    </div>
  );
}

function DdiaChapterSelector({
  available,
  selected,
  onToggle,
  onSave,
  onClear,
  saving,
  compact = false,
}: {
  available: number[];
  selected: number[];
  onToggle: (chapter: number) => void;
  onSave: () => void;
  onClear?: () => void;
  saving: boolean;
  compact?: boolean;
}) {
  if (!available.length) {
    return compact ? null : <p className="muted">No sourced DDIA chapters imported yet.</p>;
  }

  return (
    <div className={compact ? 'chapter-control compact' : 'chapter-control'}>
      <div className="chapter-grid">
        {available.map((chapter) => (
          <button
            key={chapter}
            type="button"
            className={selected.includes(chapter) ? 'chapter-option selected' : 'chapter-option'}
            onClick={() => onToggle(chapter)}
          >
            Ch. {chapter}
          </button>
        ))}
      </div>
      <div className="button-row">
        <Button size="sm" variant="primary" onClick={onSave} disabled={saving}>
          Save DDIA chapters
        </Button>
        {onClear ? (
          <Button size="sm" variant="ghost" onClick={onClear} disabled={saving || !selected.length}>
            Test all
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function WorkTargetControl({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="stepper" aria-label="Work task target">
      <button type="button" onClick={() => onChange(value - 1)} disabled={disabled || value <= 0}>
        -
      </button>
      <span>{value} work</span>
      <button type="button" onClick={() => onChange(value + 1)} disabled={disabled || value >= 6}>
        +
      </button>
    </div>
  );
}

function CommandTaskList({
  tasks,
  empty,
  topicName,
}: {
  tasks: Task[];
  empty: string;
  topicName: (topicId?: number | null) => string;
}) {
  if (!tasks.length) return <p className="muted">{empty}</p>;
  return (
    <ol className="command-list">
      {tasks.map((task) => (
        <li key={task.id}>
          <strong>{task.title}</strong>
          <span>{topicName(task.topic_id)}</span>
        </li>
      ))}
    </ol>
  );
}

function TaskPreviewList({
  tasks,
  topicName,
  selectedCount,
  mode,
  onStatus,
  onMove,
  onPriority,
  onDelete,
}: {
  tasks: Task[];
  topicName: (topicId?: number | null) => string;
  selectedCount: number;
  mode: TaskRowMode;
  onStatus?: (task: Task, status: TaskStatus) => void;
  onMove?: (task: Task, direction: 'up' | 'down') => void;
  onPriority?: (task: Task, priority: number) => void;
  onDelete?: (task: Task) => void;
}) {
  if (!tasks.length) return <EmptyState>No tasks yet.</EmptyState>;
  return (
    <div className="compact-list">
      {tasks.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          topicName={topicName}
          compact
          selected={(mode === 'priority' || mode === 'priority-status') && index < selectedCount}
          mode={mode}
          onStatus={onStatus}
          onMove={onMove}
          onPriority={onPriority}
          onDelete={onDelete}
          canMoveUp={index > 0}
          canMoveDown={index < tasks.length - 1}
        />
      ))}
    </div>
  );
}

function TaskList({
  tasks,
  topicName,
  selectedCount,
  mode,
  onStatus,
  onMove,
  onPriority,
  onDelete,
  empty,
}: {
  tasks: Task[];
  topicName: (topicId?: number | null) => string;
  selectedCount: number;
  mode: TaskRowMode;
  onStatus?: (task: Task, status: TaskStatus) => void;
  onMove?: (task: Task, direction: 'up' | 'down') => void;
  onPriority?: (task: Task, priority: number) => void;
  onDelete?: (task: Task) => void;
  empty: string;
}) {
  if (!tasks.length) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="compact-list">
      {tasks.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          topicName={topicName}
          selected={(mode === 'priority' || mode === 'priority-status') && index < selectedCount}
          mode={mode}
          onStatus={onStatus}
          onMove={onMove}
          onPriority={onPriority}
          onDelete={onDelete}
          canMoveUp={index > 0}
          canMoveDown={index < tasks.length - 1}
        />
      ))}
    </div>
  );
}

function TaskRow({
  task,
  topicName,
  mode,
  onStatus,
  onMove,
  onPriority,
  onDelete,
  compact = false,
  selected = false,
  canMoveUp = false,
  canMoveDown = false,
}: {
  task: Task;
  topicName: (topicId?: number | null) => string;
  mode: TaskRowMode;
  onStatus?: (task: Task, status: TaskStatus) => void;
  onMove?: (task: Task, direction: 'up' | 'down') => void;
  onPriority?: (task: Task, priority: number) => void;
  onDelete?: (task: Task) => void;
  compact?: boolean;
  selected?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}) {
  const showPriority = mode === 'priority' || mode === 'priority-status';
  const showPointPriority = mode === 'points-status';
  const showStatus = mode === 'status' || mode === 'priority-status' || mode === 'points-status';

  return (
    <div className={selected ? 'task-row selected-for-card' : 'task-row'}>
      <div className="task-main">
        <strong>{task.title}</strong>
        <span>
          {topicName(task.topic_id)} / {task.status}
          {task.scheduled_date ? ` / ${task.scheduled_date}` : ''}
        </span>
      </div>
      {showPriority ? (
        <div className="priority-actions" aria-label="Task priority controls">
          {selected ? <Badge tone="accent">On card</Badge> : null}
          <button type="button" onClick={() => onMove?.(task, 'up')} disabled={!canMoveUp} aria-label="Move task up">
            ↑
          </button>
          <button type="button" onClick={() => onMove?.(task, 'down')} disabled={!canMoveDown} aria-label="Move task down">
            ↓
          </button>
        </div>
      ) : null}
      {showPointPriority ? (
        <PriorityPoints
          value={taskPriority(task)}
          onChange={(priority) => onPriority?.(task, priority)}
          compact
        />
      ) : null}
      {showStatus && (!compact || task.status === 'planned') ? (
        <div className="task-actions">
          <Button size="sm" onClick={() => onStatus?.(task, 'done')} disabled={task.status === 'done'}>
            Done
          </Button>
          <Button size="sm" onClick={() => onStatus?.(task, 'missed')} disabled={task.status === 'missed'}>
            Missed
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onStatus?.(task, 'skipped')} disabled={task.status === 'skipped'}>
            Skip
          </Button>
        </div>
      ) : null}
      {onDelete ? (
        <IconButton
          label="Delete task"
          onClick={() => onDelete(task)}
          className="trash-button"
        >
          <TrashIcon />
        </IconButton>
      ) : null}
    </div>
  );
}

function PriorityPoints({
  value,
  onChange,
  compact = false,
}: {
  value: number;
  onChange: (value: number) => void;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'point-actions compact' : 'point-actions'} aria-label="Admin priority points">
      {[1, 2, 3, 4, 5].map((point) => (
        <button
          key={point}
          type="button"
          className={point === value ? 'selected' : ''}
          onClick={() => onChange(point)}
          aria-pressed={point === value}
        >
          {point}
        </button>
      ))}
    </div>
  );
}

function TargetBucket({
  title,
  bucketTopics,
  targets,
  tasks,
  today,
  onToggle,
  onEdit,
}: {
  title: string;
  bucketTopics: Topic[];
  targets: WeeklyTarget[];
  tasks: Task[];
  today: string;
  onToggle: (target: WeeklyTarget | undefined, topic: Topic | undefined) => void;
  onEdit: (target: WeeklyTarget | undefined, topic: Topic | undefined) => void;
}) {
  return (
    <Card>
      <SectionHeader eyebrow="Goals" title={title} />
      <div className="target-grid">
        {bucketTopics.map((topic) => {
          const target = targets.find((item) => item.topic_id === topic.id);
          const start = target?.current_period_start || weekStart(today);
          const done = tasks.filter(
            (task) =>
              task.topic_id === topic.id &&
              task.status === 'done' &&
              String(task.scheduled_date || task.completed_at || '').slice(0, 10) >= start,
          ).length;
          const targetValue = target?.target_value || 0;
          const progress = targetValue ? (done / targetValue) * 100 : 0;

          return (
            <div className="target-card" key={topic.id}>
              <div className="target-top">
                <div>
                  <strong>{topic.name}</strong>
                  <span>{displayCategory(topic.category)}</span>
                </div>
                <Badge tone={target?.active && topic.active ? 'good' : 'neutral'}>
                  {target?.active && topic.active ? 'Active' : 'Off'}
                </Badge>
              </div>
              <p>
                {target
                  ? `${done}/${target.target_value} ${target.target_type} this week`
                  : 'No weekly target set'}
              </p>
              <ProgressBar value={progress} />
              <div className="target-meta">
                <span>Priority {topic.priority_weight}</span>
                <div>
                  <Button size="sm" onClick={() => onToggle(target, topic)}>
                    Toggle
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onEdit(target, topic)}>
                    Edit
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function TargetGroup({
  title,
  names,
  topics,
  targets,
  tasks,
  today,
  onToggle,
  onEdit,
}: {
  title: string;
  names: string[];
  topics: Topic[];
  targets: WeeklyTarget[];
  tasks: Task[];
  today: string;
  onToggle: (target: WeeklyTarget | undefined, topic: Topic | undefined) => void;
  onEdit: (target: WeeklyTarget | undefined, topic: Topic | undefined) => void;
}) {
  return (
    <Card>
      <SectionHeader eyebrow="Weekly" title={title} />
      <div className="target-grid">
        {names.map((name) => {
          const topic = topics.find((item) => item.name.toLowerCase() === name.toLowerCase());
          const target = topic ? targets.find((item) => item.topic_id === topic.id) : undefined;
          const start = target?.current_period_start || weekStart(today);
          const done = topic
            ? tasks.filter(
                (task) =>
                  task.topic_id === topic.id &&
                  task.status === 'done' &&
                  String(task.scheduled_date || task.completed_at || '').slice(0, 10) >= start,
              ).length
            : 0;
          const targetValue = target?.target_value || 0;
          const progress = targetValue ? (done / targetValue) * 100 : 0;

          return (
            <div className={topic ? 'target-card' : 'target-card ghosted'} key={name}>
              <div className="target-top">
                <div>
                  <strong>{name}</strong>
                  <span>{topic ? titleCase(topic.category) : 'Not in inventory'}</span>
                </div>
                <Badge tone={target?.active || topic?.active ? 'good' : 'neutral'}>
                  {target?.active || topic?.active ? 'Active' : 'Off'}
                </Badge>
              </div>
              <p>
                {target
                  ? `${name}: ${done}/${target.target_value} ${target.target_type}`
                  : topic
                    ? 'No weekly target set'
                    : 'Topic not created yet'}
              </p>
              <ProgressBar value={progress} />
              <div className="target-meta">
                <span>Priority {topic?.priority_weight ?? '-'}</span>
                <div>
                  <Button size="sm" onClick={() => onToggle(target, topic)} disabled={!topic}>
                    Toggle
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onEdit(target, topic)} disabled={!topic}>
                    Edit
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function FactCard({
  fact,
  topic,
  source,
  onApprove,
  onReject,
  onEdit,
  onGenerate,
}: {
  fact: Fact;
  topic?: Topic;
  source?: Source;
  onApprove?: () => void;
  onReject?: () => void;
  onEdit?: () => void;
  onGenerate?: () => void;
}) {
  return (
    <div className="fact-card">
      <div className="badge-row">
        <Badge tone="accent">{topic?.name || 'Topic'}</Badge>
        {source?.title ? <Badge>{source.title}</Badge> : null}
      </div>
      <p className="fact-text">{fact.fact_text}</p>
      <p className="muted">{fact.explanation}</p>
      {fact.tags?.length ? (
        <div className="tag-row">
          {fact.tags.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      ) : null}
      <div className="button-row">
        {onApprove ? (
          <Button size="sm" variant="primary" onClick={onApprove}>
            Approve
          </Button>
        ) : null}
        {onReject ? (
          <Button size="sm" variant="danger" onClick={onReject}>
            Reject
          </Button>
        ) : null}
        {onEdit ? (
          <Button size="sm" variant="ghost" onClick={onEdit}>
            Edit
          </Button>
        ) : null}
        {onGenerate ? (
          <Button size="sm" variant="primary" onClick={onGenerate}>
            Generate questions
          </Button>
        ) : null}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
