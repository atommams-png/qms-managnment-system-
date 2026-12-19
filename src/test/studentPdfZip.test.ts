import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { exportAllStudentsBreakdownZip, exportQuestionPaperPdf, exportStudentBreakdownPdf, sanitizePdfText } from '@/lib/pdfUtils';
import { Exam, Candidate, ExamResult, ExamAttempt } from '@/lib/types';

const mockExam: Exam = {
  id: 'exam-1',
  name: 'Coding, Passage & General Aptitude Assessment',
  code: 'SWM9EP',
  createdAt: '2026-11-30T00:00:00Z',
  isActive: true,
  settings: {
    duration: 45,
    marksPerQuestion: 1,
    negativeMarks: 0.25,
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
      id: 'q-code',
      examId: 'exam-1',
      type: 'mcq',
      section: 'Coding MCQ',
      marks: 2,
      negativeMarks: 0.5,
      text: 'What will be the output?\n\n```python\nprint(1 + 2)\n```',
      options: ['2', '3', '4', 'Error'],
      correctAnswer: 1,
    },
    {
      id: 'q-rc',
      examId: 'exam-1',
      type: 'reading-comprehension',
      section: 'Passage Questions',
      marks: 2,
      negativeMarks: 0.25,
      passage: 'Edge computing moves processing closer to sensors to reduce latency.',
      passageGroupId: 'pg-1',
      text: 'What does edge computing reduce?',
      options: ['Battery capacity', 'Latency', 'Sensor count', 'Clock speed'],
      correctAnswer: 1,
    },
    {
      id: 'q-gen',
      examId: 'exam-1',
      type: 'mcq',
      section: 'General MCQ',
      marks: 1,
      negativeMarks: 0.25,
      text: 'Which data structure follows LIFO?',
      options: ['Queue', 'Stack', 'Heap', 'Graph'],
      correctAnswer: 1,
    },
  ],
};

const mockCandidates: Candidate[] = [
  {
    id: 'c-1',
    examId: 'exam-1',
    name: 'Priya Nair',
    email: 'priya@example.edu',
    phone: '9845011222',
    college: 'MSRIT',
    usn: '1MS23CS014',
    department: 'CSE',
    section: 'A',
    deviceName: 'MacBook (macOS)',
    registeredAt: '2026-11-30T01:00:00Z',
  },
  {
    id: 'c-2',
    examId: 'exam-1',
    name: 'Rohan Verma',
    email: 'rohan@example.edu',
    phone: '9845011224',
    college: 'MSRIT',
    usn: '1MS23IS022',
    department: 'ISE',
    section: 'B',
    deviceName: 'Android Phone',
    registeredAt: '2026-11-30T01:05:00Z',
  },
];

const mockAttempts: ExamAttempt[] = [
  {
    id: 'att-1',
    candidateId: 'c-1',
    examId: 'exam-1',
    startedAt: '2026-11-30T02:00:00Z',
    submittedAt: '2026-11-30T02:20:00Z',
    tabSwitches: 1,
    isSubmitted: true,
    answers: [
      { questionId: 'q-code', selectedAnswer: 1 },
      { questionId: 'q-rc', selectedAnswer: 0 },
      { questionId: 'q-gen', selectedAnswer: null },
    ],
  },
];

const mockResults: ExamResult[] = [
  {
    attemptId: 'att-1',
    candidateId: 'c-1',
    examId: 'exam-1',
    totalQuestions: 3,
    correctAnswers: 1,
    wrongAnswers: 1,
    unanswered: 1,
    totalMarks: 5,
    obtainedMarks: 1.75,
    percentage: 35,
  },
];

describe('Individual Student PDF & All-Students ZIP Export', () => {
  let capturedBlobs: Blob[] = [];
  let origCreateObjectURL: typeof URL.createObjectURL;
  let origRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    capturedBlobs = [];
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob);
      return 'blob:mock-url';
    });
    URL.revokeObjectURL = vi.fn();

    // Simulate an SPA server returning 200 HTML fallback for static fetches;
    // bundled Century Gothic fonts must still load cleanly without throwing.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob(['<!doctype html><html></html>'], { type: 'text/html' }),
        arrayBuffer: async () => new TextEncoder().encode('<!doctype html><html></html>').buffer,
      }))
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('bundles every student individual breakdown PDF into a valid ZIP archive', async () => {
    const progressCalls: Array<[number, number]> = [];
    const res = await exportAllStudentsBreakdownZip(
      mockExam,
      mockCandidates,
      mockResults,
      mockAttempts,
      (done, total) => progressCalls.push([done, total])
    );

    expect(res.count).toBe(2);
    expect(res.filename).toContain('SWM9EP');
    expect(res.filename.endsWith('.zip')).toBe(true);
    expect(progressCalls).toEqual([[1, 2], [2, 2]]);
    expect(capturedBlobs).toHaveLength(1);

    const zipBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(capturedBlobs[0]);
    });
    const loadedZip = await JSZip.loadAsync(zipBytes);
    const filenames = Object.keys(loadedZip.files);

    expect(filenames).toEqual([
      '01_1MS23CS014_Priya_Nair.pdf',
      '02_1MS23IS022_Rohan_Verma.pdf',
    ]);

    for (const name of filenames) {
      const pdfBytes = await loadedZip.files[name].async('uint8array');
      const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
      expect(header).toBe('%PDF-');
      expect(pdfBytes.byteLength).toBeGreaterThan(1500);
    }
  });

  it('exports a single student breakdown PDF without throwing', async () => {
    await expect(
      exportStudentBreakdownPdf(mockExam, mockCandidates[0], mockResults[0], mockAttempts[0])
    ).resolves.toBeUndefined();
  });

  it('sanitizes non-WinAnsi symbols and exports question paper PDF cleanly', async () => {
    expect(sanitizePdfText("Shows 'High' if Salary ≥ ₹50,000 → Bonus")).toBe(
      "Shows 'High' if Salary >= Rs. 50,000 -> Bonus"
    );

    const unicodeExam: Exam = {
      ...mockExam,
      questions: [
        ...mockExam.questions,
        {
          id: 'q-unicode',
          examId: 'exam-1',
          type: 'mcq',
          section: 'Excel Functions',
          marks: 1,
          text: "In the employee master sheet, Aanya from HR wants a column that shows 'High' if Salary ≥ ₹50,000 and 'Low' otherwise.",
          options: ['IFS', 'VLOOKUP', 'IF', 'COUNTIF'],
          correctAnswer: 2,
        },
      ],
    };

    await expect(exportQuestionPaperPdf(unicodeExam)).resolves.toBeUndefined();
  });
});
