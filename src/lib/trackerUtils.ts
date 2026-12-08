import { TrackerExamSummary, TrackerStudentRecord } from './types';
import { parseExamScheduleDate, parseUtcTimestamp } from './dateUtils';

export type TrackerTimeRange = 'day' | 'week' | 'month' | 'all' | 'custom';

export interface DailyTrackerRow {
  dateKey: string;
  displayDate: string;
  dayName: string;
  examsCreated: number;
  examsConducted: number;
  studentsRegistered: number;
  attemptsStarted: number;
  submissionsCompleted: number;
  pendingCount: number;
  avgPercentage: number | null;
  highestPercentage: number | null;
  passRate: number | null;
  avgTimeSeconds: number | null;
  tabSwitches: number;
}

export interface PeriodRollupRow {
  periodKey: string;
  periodLabel: string;
  examsCreated: number;
  examsConducted: number;
  studentsRegistered: number;
  attemptsStarted: number;
  submissionsCompleted: number;
  pendingCount: number;
  avgPercentage: number | null;
  highestPercentage: number | null;
  passRate: number | null;
  avgTimeSeconds: number | null;
  tabSwitches: number;
}

export interface ExamTrackerRow {
  exam: TrackerExamSummary;
  status: 'Active' | 'Not Started' | 'Expired' | 'Inactive';
  registeredCount: number;
  attemptedCount: number;
  submittedCount: number;
  inProgressCount: number;
  avgPercentage: number | null;
  highestPercentage: number | null;
  lowestPercentage: number | null;
  passedCount: number;
  avgTimeSeconds: number | null;
  tabSwitches: number;
}

export interface TrackerKPIs {
  totalExams: number;
  examsConducted: number;
  totalRegistered: number;
  totalAttempted: number;
  totalSubmitted: number;
  inProgressOrPending: number;
  avgPercentage: number | null;
  passRate: number | null;
  avgTimeSeconds: number | null;
  totalTabSwitches: number;
}

export interface TrackerSummaryResult {
  rangeLabel: string;
  kpis: TrackerKPIs;
  dailyRows: DailyTrackerRow[];
  weeklyRows: PeriodRollupRow[];
  monthlyRows: PeriodRollupRow[];
  examRows: ExamTrackerRow[];
  filteredRecords: TrackerStudentRecord[];
}

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDDMMYYYY(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

export function formatUtcTimestampLocal(value?: string | null): string {
  const date = parseUtcTimestamp(value);
  if (!date) return '-';
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  const time = date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return `${d}/${m}/${y}, ${time}`;
}

export function getRecordDurationSeconds(record: TrackerStudentRecord): number | null {
  if (!record.isSubmitted || !record.startedAt || !record.submittedAt) return null;
  const start = parseUtcTimestamp(record.startedAt);
  const end = parseUtcTimestamp(record.submittedAt);
  if (!start || !end) return null;
  const diffSec = Math.round((end.getTime() - start.getTime()) / 1000);
  if (!Number.isFinite(diffSec) || diffSec < 0) return null;
  return diffSec;
}

export function formatDurationSeconds(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '-';
  }
  const rounded = Math.round(totalSeconds);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m ${secs}s`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

export function getExamTrackerStatus(exam: TrackerExamSummary): 'Active' | 'Not Started' | 'Expired' | 'Inactive' {
  if (!exam.isActive) return 'Inactive';
  const now = new Date();
  if (exam.startDateTime) {
    const start = parseExamScheduleDate(exam.startDateTime);
    if (start && now < start) return 'Not Started';
  }
  if (exam.endDateTime) {
    const end = parseExamScheduleDate(exam.endDateTime);
    if (end && now > end) return 'Expired';
  }
  return 'Active';
}

export function getRangeBounds(
  range: TrackerTimeRange,
  customStart?: string,
  customEnd?: string
): { start: Date | null; end: Date | null; label: string } {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (range === 'day') {
    return {
      start: todayStart,
      end: todayEnd,
      label: `Today (${formatDateDDMMYYYY(todayStart)})`,
    };
  }

  if (range === 'week') {
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - 6);
    return {
      start: weekStart,
      end: todayEnd,
      label: `Last 7 Days / 1 Week (${formatDateDDMMYYYY(weekStart)} - ${formatDateDDMMYYYY(todayEnd)})`,
    };
  }

  if (range === 'month') {
    const monthStart = new Date(todayStart);
    monthStart.setDate(monthStart.getDate() - 29);
    return {
      start: monthStart,
      end: todayEnd,
      label: `Last 30 Days / 1 Month (${formatDateDDMMYYYY(monthStart)} - ${formatDateDDMMYYYY(todayEnd)})`,
    };
  }

  if (range === 'custom') {
    const start = customStart ? parseExamScheduleDate(`${customStart} 00:00:00`) : null;
    const end = customEnd ? parseExamScheduleDate(`${customEnd} 23:59:59`) : null;
    if (start && end) {
      return {
        start,
        end,
        label: `Custom Range (${formatDateDDMMYYYY(start)} - ${formatDateDDMMYYYY(end)})`,
      };
    }
    if (start) {
      return { start, end: todayEnd, label: `From ${formatDateDDMMYYYY(start)}` };
    }
    if (end) {
      return { start: null, end, label: `Until ${formatDateDDMMYYYY(end)}` };
    }
    return { start: null, end: null, label: 'Custom Range (All)' };
  }

  return {
    start: null,
    end: null,
    label: 'All Time',
  };
}

function isWithinBounds(date: Date | null, start: Date | null, end: Date | null): boolean {
  if (!date) return false;
  if (start && date.getTime() < start.getTime()) return false;
  if (end && date.getTime() > end.getTime()) return false;
  return true;
}

export function getRecordActivityDate(record: TrackerStudentRecord): Date | null {
  return parseUtcTimestamp(record.submittedAt || record.startedAt || record.registeredAt);
}

function getWeekStart(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  d.setDate(d.getDate() + diff);
  return d;
}

interface PeriodAccumulator {
  label: string;
  dateObj: Date;
  examsCreated: Set<string>;
  examsConducted: Set<string>;
  studentsRegistered: number;
  attemptsStarted: number;
  submissionsCompleted: number;
  pendingCount: number;
  submittedPercentages: number[];
  durationSeconds: number[];
  tabSwitches: number;
}

function finalizePeriodMetrics(acc: PeriodAccumulator) {
  const pcts = acc.submittedPercentages;
  const avgPercentage =
    pcts.length > 0
      ? Math.round((pcts.reduce((a, v) => a + v, 0) / pcts.length) * 100) / 100
      : null;
  const highestPercentage = pcts.length > 0 ? Math.max(...pcts) : null;
  const passRate =
    pcts.length > 0
      ? Math.round((pcts.filter((p) => p >= 50).length / pcts.length) * 10000) / 100
      : null;
  const durs = acc.durationSeconds;
  const avgTimeSeconds =
    durs.length > 0 ? Math.round(durs.reduce((a, v) => a + v, 0) / durs.length) : null;

  return {
    examsCreated: acc.examsCreated.size,
    examsConducted: acc.examsConducted.size,
    studentsRegistered: acc.studentsRegistered,
    attemptsStarted: acc.attemptsStarted,
    submissionsCompleted: acc.submissionsCompleted,
    pendingCount: acc.pendingCount,
    avgPercentage,
    highestPercentage,
    passRate,
    avgTimeSeconds,
    tabSwitches: acc.tabSwitches,
  };
}

export function computeTrackerSummary(params: {
  exams: TrackerExamSummary[];
  records: TrackerStudentRecord[];
  range: TrackerTimeRange;
  customStart?: string;
  customEnd?: string;
  selectedExamId?: string;
  searchQuery?: string;
}): TrackerSummaryResult {
  const {
    exams,
    records,
    range,
    customStart,
    customEnd,
    selectedExamId = 'all',
    searchQuery = '',
  } = params;

  const { start, end, label: rangeLabel } = getRangeBounds(range, customStart, customEnd);
  const query = searchQuery.trim().toLowerCase();

  // Filter exams by exam selector & search query
  const matchingExams = exams.filter((e) => {
    if (selectedExamId !== 'all' && e.id !== selectedExamId) return false;
    if (query) {
      const matchesExam =
        e.name.toLowerCase().includes(query) ||
        e.code.toLowerCase().includes(query);
      if (!matchesExam) {
        const hasMatchingRecord = records.some(
          (r) =>
            r.examId === e.id &&
            (r.candidateName.toLowerCase().includes(query) ||
              r.usn.toLowerCase().includes(query) ||
              r.email.toLowerCase().includes(query) ||
              r.college.toLowerCase().includes(query) ||
              r.department.toLowerCase().includes(query))
        );
        if (!hasMatchingRecord) return false;
      }
    }
    return true;
  });

  // Filter student records by exam, search, and date bounds
  const filteredRecords = records.filter((r) => {
    if (selectedExamId !== 'all' && r.examId !== selectedExamId) return false;
    if (query) {
      const hit =
        r.examName.toLowerCase().includes(query) ||
        r.examCode.toLowerCase().includes(query) ||
        r.candidateName.toLowerCase().includes(query) ||
        r.usn.toLowerCase().includes(query) ||
        r.email.toLowerCase().includes(query) ||
        r.phone.toLowerCase().includes(query) ||
        r.college.toLowerCase().includes(query) ||
        r.department.toLowerCase().includes(query);
      if (!hit) return false;
    }

    if (!start && !end) return true;
    const regDate = parseUtcTimestamp(r.registeredAt);
    const startDate = parseUtcTimestamp(r.startedAt);
    const subDate = parseUtcTimestamp(r.submittedAt);
    return (
      isWithinBounds(regDate, start, end) ||
      isWithinBounds(startDate, start, end) ||
      isWithinBounds(subDate, start, end)
    );
  });

  const dayBuckets = new Map<string, PeriodAccumulator>();
  const weekBuckets = new Map<string, PeriodAccumulator>();
  const monthBuckets = new Map<string, PeriodAccumulator>();

  const ensureDay = (date: Date) => {
    const key = toLocalDateKey(date);
    let b = dayBuckets.get(key);
    if (!b) {
      const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      b = {
        label: formatDateDDMMYYYY(d),
        dateObj: d,
        examsCreated: new Set(),
        examsConducted: new Set(),
        studentsRegistered: 0,
        attemptsStarted: 0,
        submissionsCompleted: 0,
        pendingCount: 0,
        submittedPercentages: [],
        durationSeconds: [],
        tabSwitches: 0,
      };
      dayBuckets.set(key, b);
    }
    return b;
  };

  const ensureWeek = (date: Date) => {
    const ws = getWeekStart(date);
    const we = new Date(ws);
    we.setDate(we.getDate() + 6);
    const key = toLocalDateKey(ws);
    let b = weekBuckets.get(key);
    if (!b) {
      b = {
        label: `${formatDateDDMMYYYY(ws)} - ${formatDateDDMMYYYY(we)}`,
        dateObj: ws,
        examsCreated: new Set(),
        examsConducted: new Set(),
        studentsRegistered: 0,
        attemptsStarted: 0,
        submissionsCompleted: 0,
        pendingCount: 0,
        submittedPercentages: [],
        durationSeconds: [],
        tabSwitches: 0,
      };
      weekBuckets.set(key, b);
    }
    return b;
  };

  const ensureMonth = (date: Date) => {
    const ms = new Date(date.getFullYear(), date.getMonth(), 1);
    const key = `${ms.getFullYear()}-${String(ms.getMonth() + 1).padStart(2, '0')}`;
    let b = monthBuckets.get(key);
    if (!b) {
      b = {
        label: ms.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        dateObj: ms,
        examsCreated: new Set(),
        examsConducted: new Set(),
        studentsRegistered: 0,
        attemptsStarted: 0,
        submissionsCompleted: 0,
        pendingCount: 0,
        submittedPercentages: [],
        durationSeconds: [],
        tabSwitches: 0,
      };
      monthBuckets.set(key, b);
    }
    return b;
  };

  const getBucketsForDate = (date: Date) => [ensureDay(date), ensureWeek(date), ensureMonth(date)];

  // Pre-populate every calendar day/week/month for bounded ranges (<= 90 days)
  if (start && end) {
    const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays >= 0 && diffDays <= 90) {
      const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      while (cursor <= endDay) {
        getBucketsForDate(cursor);
        cursor.setDate(cursor.getDate() + 1);
      }
    }
  }

  for (const exam of matchingExams) {
    const created = parseUtcTimestamp(exam.createdAt);
    if (created && isWithinBounds(created, start, end)) {
      for (const b of getBucketsForDate(created)) {
        b.examsCreated.add(exam.id);
      }
    }
  }

  for (const r of filteredRecords) {
    const regDate = parseUtcTimestamp(r.registeredAt);
    if (regDate && isWithinBounds(regDate, start, end)) {
      for (const b of getBucketsForDate(regDate)) {
        b.studentsRegistered += 1;
        b.examsConducted.add(r.examId);
      }
    }

    const startDate = parseUtcTimestamp(r.startedAt);
    if (startDate && isWithinBounds(startDate, start, end)) {
      for (const b of getBucketsForDate(startDate)) {
        b.attemptsStarted += 1;
        b.examsConducted.add(r.examId);
        if (!r.isSubmitted) {
          b.pendingCount += 1;
          b.tabSwitches += r.tabSwitches || 0;
        }
      }
    }

    const subDate = parseUtcTimestamp(r.submittedAt);
    if (r.isSubmitted && subDate && isWithinBounds(subDate, start, end)) {
      const durSec = getRecordDurationSeconds(r);
      for (const b of getBucketsForDate(subDate)) {
        b.submissionsCompleted += 1;
        b.examsConducted.add(r.examId);
        b.tabSwitches += r.tabSwitches || 0;
        if (r.percentage !== null && r.percentage !== undefined) {
          b.submittedPercentages.push(Number(r.percentage));
        }
        if (durSec !== null) {
          b.durationSeconds.push(durSec);
        }
      }
    }
  }

  const dailyRows: DailyTrackerRow[] = Array.from(dayBuckets.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([dateKey, b]) => ({
      dateKey,
      displayDate: b.label,
      dayName: b.dateObj.toLocaleDateString('en-US', { weekday: 'short' }),
      ...finalizePeriodMetrics(b),
    }));

  const weeklyRows: PeriodRollupRow[] = Array.from(weekBuckets.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([periodKey, b]) => ({
      periodKey,
      periodLabel: b.label,
      ...finalizePeriodMetrics(b),
    }));

  const monthlyRows: PeriodRollupRow[] = Array.from(monthBuckets.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([periodKey, b]) => ({
      periodKey,
      periodLabel: b.label,
      ...finalizePeriodMetrics(b),
    }));

  // Exam-wise aggregation
  const recordsByExam = new Map<string, TrackerStudentRecord[]>();
  for (const r of filteredRecords) {
    const list = recordsByExam.get(r.examId) || [];
    list.push(r);
    recordsByExam.set(r.examId, list);
  }

  const examRows: ExamTrackerRow[] = matchingExams.map((exam) => {
    const list = recordsByExam.get(exam.id) || [];
    const attempted = list.filter((r) => Boolean(r.attemptId));
    const submitted = list.filter((r) => r.isSubmitted);
    const pcts = submitted
      .map((r) => r.percentage)
      .filter((p): p is number => p !== null && p !== undefined);
    const durs = submitted
      .map(getRecordDurationSeconds)
      .filter((d): d is number => d !== null);

    return {
      exam,
      status: getExamTrackerStatus(exam),
      registeredCount: list.length,
      attemptedCount: attempted.length,
      submittedCount: submitted.length,
      inProgressCount: attempted.length - submitted.length,
      avgPercentage:
        pcts.length > 0
          ? Math.round((pcts.reduce((acc, v) => acc + v, 0) / pcts.length) * 100) / 100
          : null,
      highestPercentage: pcts.length > 0 ? Math.max(...pcts) : null,
      lowestPercentage: pcts.length > 0 ? Math.min(...pcts) : null,
      passedCount: pcts.filter((p) => p >= 50).length,
      avgTimeSeconds:
        durs.length > 0 ? Math.round(durs.reduce((acc, v) => acc + v, 0) / durs.length) : null,
      tabSwitches: list.reduce((acc, r) => acc + (r.tabSwitches || 0), 0),
    };
  });

  // Overall KPIs
  const conductedExamIds = new Set(filteredRecords.map((r) => r.examId));
  const attemptedRecords = filteredRecords.filter((r) => Boolean(r.attemptId));
  const submittedRecords = filteredRecords.filter((r) => r.isSubmitted);
  const allPcts = submittedRecords
    .map((r) => r.percentage)
    .filter((p): p is number => p !== null && p !== undefined);
  const allDurs = submittedRecords
    .map(getRecordDurationSeconds)
    .filter((d): d is number => d !== null);
  const passedTotal = allPcts.filter((p) => p >= 50).length;

  const kpis: TrackerKPIs = {
    totalExams: matchingExams.length,
    examsConducted: conductedExamIds.size,
    totalRegistered: filteredRecords.length,
    totalAttempted: attemptedRecords.length,
    totalSubmitted: submittedRecords.length,
    inProgressOrPending: attemptedRecords.length - submittedRecords.length,
    avgPercentage:
      allPcts.length > 0
        ? Math.round((allPcts.reduce((acc, v) => acc + v, 0) / allPcts.length) * 100) / 100
        : null,
    passRate:
      allPcts.length > 0 ? Math.round((passedTotal / allPcts.length) * 10000) / 100 : null,
    avgTimeSeconds:
      allDurs.length > 0 ? Math.round(allDurs.reduce((acc, v) => acc + v, 0) / allDurs.length) : null,
    totalTabSwitches: filteredRecords.reduce((acc, r) => acc + (r.tabSwitches || 0), 0),
  };

  return {
    rangeLabel,
    kpis,
    dailyRows,
    weeklyRows,
    monthlyRows,
    examRows,
    filteredRecords,
  };
}
