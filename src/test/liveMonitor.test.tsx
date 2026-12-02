import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { parseExamScheduleDate, parseUtcTimestamp, toUtcIsoString } from '@/lib/dateUtils';
import LiveExamMonitor from '@/components/LiveExamMonitor';
import { Candidate, Exam, ExamAttempt } from '@/lib/types';

function formatUtcMySqlTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

function formatLocalMySqlDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

describe('Timestamp parsing utilities', () => {
  it('treats bare MySQL TIMESTAMP strings as UTC', () => {
    const parsed = parseUtcTimestamp('2026-12-01 11:30:00');
    expect(parsed).not.toBeNull();
    expect(parsed?.toISOString()).toBe('2026-12-01T11:30:00.000Z');
    expect(toUtcIsoString('2026-12-01 11:30:00')).toBe('2026-12-01T11:30:00.000Z');
  });

  it('preserves explicit ISO offsets in parseUtcTimestamp', () => {
    expect(toUtcIsoString('2026-12-01T17:00:00+05:30')).toBe('2026-12-01T11:30:00.000Z');
  });

  it('keeps parseExamScheduleDate in local wall-clock time', () => {
    const localDate = parseExamScheduleDate('2026-12-01 17:26:00');
    expect(localDate).not.toBeNull();
    expect(localDate?.getFullYear()).toBe(2026);
    expect(localDate?.getMonth()).toBe(11);
    expect(localDate?.getDate()).toBe(1);
    expect(localDate?.getHours()).toBe(17);
    expect(localDate?.getMinutes()).toBe(26);
  });
});

describe('LiveExamMonitor live active status', () => {
  const fixedNow = new Date('2026-12-01T11:42:00.000Z'); // 17:12:00 IST

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts unsubmitted attempts with bare MySQL UTC startedAt as Live Active during an ongoing exam', () => {
    const started10MinsAgoUtc = formatUtcMySqlTimestamp(new Date(fixedNow.getTime() - 10 * 60 * 1000));
    const updated10SecsAgoUtc = formatUtcMySqlTimestamp(new Date(fixedNow.getTime() - 10 * 1000));
    const windowStartLocal = formatLocalMySqlDateTime(new Date(fixedNow.getTime() - 60 * 60 * 1000));
    const windowEndLocal = formatLocalMySqlDateTime(new Date(fixedNow.getTime() + 14 * 60 * 1000));

    const exam: Exam = {
      id: 'exam-live-1',
      name: 'CIMS Pre Assessment',
      code: '3D7IDE',
      createdAt: '2026-12-01T04:00:00Z',
      isActive: true,
      startDateTime: windowStartLocal,
      endDateTime: windowEndLocal,
      settings: {
        duration: 60,
        marksPerQuestion: 1,
        negativeMarks: 0,
        showResult: true,
        randomOrder: false,
        fullscreenMode: true,
        tabSwitchDetection: true,
        maxTabSwitches: 3,
        navigationPanel: true,
        questionTimer: 0,
      },
      questions: [
        {
          id: 'q1',
          examId: 'exam-live-1',
          type: 'mcq',
          text: 'Sample question',
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: 0,
        },
      ],
    };

    const candidates: Candidate[] = [
      {
        id: 'cand-1',
        examId: 'exam-live-1',
        name: 'Active Student',
        email: 'active@example.com',
        phone: '9999999999',
        college: 'Test',
        usn: '1MS23CS001',
        department: 'CSE',
        section: 'A',
        registeredAt: started10MinsAgoUtc,
      },
      {
        id: 'cand-2',
        examId: 'exam-live-1',
        name: 'Finished Student',
        email: 'done@example.com',
        phone: '8888888888',
        college: 'Test',
        usn: '1MS23CS002',
        department: 'CSE',
        section: 'A',
        registeredAt: started10MinsAgoUtc,
      },
    ];

    const attempts: ExamAttempt[] = [
      {
        id: 'att-1',
        candidateId: 'cand-1',
        examId: 'exam-live-1',
        startedAt: started10MinsAgoUtc,
        updatedAt: updated10SecsAgoUtc,
        submittedAt: null,
        tabSwitches: 0,
        isSubmitted: false,
        answers: [{ questionId: 'q1', selectedAnswer: 0 }],
      },
      {
        id: 'att-2',
        candidateId: 'cand-2',
        examId: 'exam-live-1',
        startedAt: started10MinsAgoUtc,
        updatedAt: updated10SecsAgoUtc,
        submittedAt: updated10SecsAgoUtc,
        tabSwitches: 0,
        isSubmitted: true,
        answers: [{ questionId: 'q1', selectedAnswer: 1 }],
      },
    ];

    render(
      <LiveExamMonitor
        exam={exam}
        candidates={candidates}
        attempts={attempts}
        results={[]}
        onRefresh={async () => {}}
      />
    );

    const statusSelect = screen.getByLabelText('Filter by Live Status');
    expect(statusSelect).toHaveTextContent('Live Active (1)');
    expect(statusSelect).toHaveTextContent('Submitted (1)');
    expect(screen.queryByText('Auto-submitted (Expired)')).not.toBeInTheDocument();
  });
});
