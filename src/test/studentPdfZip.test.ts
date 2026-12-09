import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import {
  exportAllStudentsBreakdownZip,
  exportStudentBreakdownPdf,
  exportQuestionPaperPdf,
  exportExamDetailedPdfReport,
  sanitizePdfText,
} from '@/lib/pdfUtils';
import {
  EXCEL_FONT_NAME,
  applyCenturyGothicToWorkbook,
  exportExamResultsToExcel,
  downloadExamQuestionPaper,
} from '@/lib/excelUtils';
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

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/fonts/')) {
          const fontPath = path.join(process.cwd(), 'public', url.replace(/^\//, ''));
          if (fs.existsSync(fontPath)) {
            const buf = fs.readFileSync(fontPath);
            return {
              ok: true,
              arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
            };
          }
        }
        return { ok: false };
      })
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

  it('sanitizes Rupee and non-WinAnsi Unicode symbols without UTF-16 spacing corruption', async () => {
    expect(sanitizePdfText('A machine costs ₹1,20,000 and freight is ₹8,000 → total ≥ ₹10,000')).toBe(
      'A machine costs Rs. 1,20,000 and freight is Rs. 8,000 -> total >= Rs. 10,000'
    );
    expect(sanitizePdfText('Item • Note — Ready')).toBe('Item • Note — Ready');

    const unicodeExam: Exam = {
      ...mockExam,
      questions: [
        {
          id: 'q-acc-1',
          examId: 'exam-1',
          type: 'mcq',
          section: 'Accountancy',
          marks: 1,
          negativeMarks: 0,
          text: 'A machine is purchased for ₹1,20,000, installation costs ₹8,000 and freight to bring it is ₹2,000. Its estimated residual value is ₹10,000. What is the depreciable amount under the straight-line method?',
          options: ['₹1,00,000', '₹1,10,000', '₹1,20,000', '₹1,30,000'],
          correctAnswer: 2,
        },
        {
          id: 'q-apt-2',
          examId: 'exam-1',
          type: 'mcq',
          section: 'Quantitative Aptitude',
          marks: 1,
          negativeMarks: 0,
          text: 'A laptop marked at ₹50,000 is sold at a discount of 12%. If GST is excluded from the calculation, what is the selling price before tax?',
          options: ['₹43,000', '₹46,000', '₹44,000', '₹45,000'],
          correctAnswer: 2,
        },
      ],
    };

    const unicodeAttempts: ExamAttempt[] = [
      {
        id: 'att-u1',
        candidateId: 'c-1',
        examId: 'exam-1',
        startedAt: '2026-11-30T02:00:00Z',
        submittedAt: '2026-11-30T02:20:00Z',
        tabSwitches: 0,
        isSubmitted: true,
        answers: [
          { questionId: 'q-acc-1', selectedAnswer: 2 },
          { questionId: 'q-apt-2', selectedAnswer: 1 },
        ],
      },
    ];

    const unicodeResults: ExamResult[] = [
      {
        attemptId: 'att-u1',
        candidateId: 'c-1',
        examId: 'exam-1',
        totalQuestions: 2,
        correctAnswers: 1,
        wrongAnswers: 1,
        unanswered: 0,
        totalMarks: 2,
        obtainedMarks: 1,
        percentage: 50,
      },
    ];

    const capturedPdfStreams: string[] = [];
    const renderedTextChunks: string[] = [];
    const initializedHook: [string, (this: jsPDF) => void] = [
      'initialized',
      function (this: jsPDF) {
        const docRef = this;
        const origText = docRef.text.bind(docRef);
        docRef.text = ((text: string | string[], x: number, y: number, opts?: any, transform?: any) => {
          const items = Array.isArray(text) ? text : [text];
          for (const item of items) {
            renderedTextChunks.push(String(item));
          }
          return origText(text, x, y, opts, transform);
        }) as typeof docRef.text;
        docRef.save = (() => {
          capturedPdfStreams.push(docRef.output());
          return docRef;
        }) as typeof docRef.save;
      },
    ];
    (jsPDF as any).API.events.push(initializedHook);

    try {
      await exportQuestionPaperPdf(unicodeExam);
      await exportStudentBreakdownPdf(unicodeExam, mockCandidates[0], unicodeResults[0], unicodeAttempts[0]);
      await exportExamDetailedPdfReport(unicodeExam, [mockCandidates[0]], unicodeResults, unicodeAttempts);
    } finally {
      const events = (jsPDF as any).API.events as any[];
      const idx = events.indexOf(initializedHook);
      if (idx !== -1) events.splice(idx, 1);
    }

    expect(capturedPdfStreams).toHaveLength(3);
    for (const pdfRaw of capturedPdfStreams) {
      expect(pdfRaw.startsWith('%PDF-')).toBe(true);
      expect(pdfRaw).toContain('/BaseFont /CenturyGothic');
      // Ensure every Tf font-selection operator in page streams uses embedded CenturyGothic (/F15-/F18), not built-in /F1-/F14
      const tfIds = [...pdfRaw.matchAll(/\/F(\d+)\s+[\d.]+\s+Tf/g)].map((m) => Number(m[1]));
      expect(tfIds.length).toBeGreaterThan(0);
      for (const id of tfIds) {
        expect(id).toBeGreaterThanOrEqual(15);
      }
      expect(pdfRaw).not.toMatch(/\( A   m a c h i n e|\( R s \./);
      expect(pdfRaw).not.toMatch(/C o r r e c t   A n s w e r/);
      expect(pdfRaw).not.toContain('¹1,20,000');
    }
    expect(renderedTextChunks.some((t) => t.includes('Rs. 1,20,000'))).toBe(true);
    expect(renderedTextChunks.some((t) => t.includes('Correct Answer'))).toBe(true);
    expect(renderedTextChunks.some((t) => /[₹✓¹]/.test(t))).toBe(false);
  });

  it('applies Century Gothic font across all Excel workbook exports', async () => {
    await exportExamResultsToExcel(mockExam, mockCandidates, mockResults, mockAttempts);
    await downloadExamQuestionPaper(mockExam);

    expect(capturedBlobs).toHaveLength(2);
    for (const blob of capturedBlobs) {
      const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      expect(wb.worksheets.length).toBeGreaterThan(0);
      wb.eachSheet((ws) => {
        ws.eachRow({ includeEmpty: false }, (row) => {
          row.eachCell({ includeEmpty: false }, (cell) => {
            expect(cell.font?.name).toBe(EXCEL_FONT_NAME);
          });
        });
      });
    }

    const sampleWb = new ExcelJS.Workbook();
    const ws = sampleWb.addWorksheet('Test');
    const row = ws.addRow(['Code']);
    row.getCell(1).font = { name: 'Consolas', size: 10 };
    applyCenturyGothicToWorkbook(sampleWb);
    expect(row.getCell(1).font?.name).toBe('Century Gothic');
  });
});
