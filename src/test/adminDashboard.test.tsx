import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminDashboard from '@/pages/AdminDashboard';
import * as store from '@/lib/store';
import { Exam } from '@/lib/types';

vi.mock('@/components/Header', () => ({
  default: ({ title, children }: { title: string; children?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {children}
    </header>
  ),
}));

describe('AdminDashboard refresh performance', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(store, 'getAdminSession').mockReturnValue('admin-1');
  });

  it('loads dashboard totals from getExams() in a single request without per-exam N+1 calls', async () => {
    const mockExams: Exam[] = Array.from({ length: 145 }, (_, idx) => ({
      id: `exam-${idx}`,
      name: `Exam ${idx + 1}`,
      code: `CODE${idx}`,
      createdAt: '2026-12-01T00:00:00Z',
      isActive: true,
      questionCount: 30,
      candidateCount: 10,
      submittedCount: 8,
      questions: [],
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
    }));

    const getExamsSpy = vi.spyOn(store, 'getExams').mockResolvedValue(mockExams);
    const getCandidatesSpy = vi.spyOn(store, 'getCandidates');
    const getAttemptsSpy = vi.spyOn(store, 'getAttempts');

    render(
      <MemoryRouter>
        <AdminDashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading exams...')).not.toBeInTheDocument();
    });

    expect(getExamsSpy).toHaveBeenCalledTimes(1);
    expect(getCandidatesSpy).not.toHaveBeenCalled();
    expect(getAttemptsSpy).not.toHaveBeenCalled();

    expect(screen.getByText('145')).toBeInTheDocument();
    expect(screen.getByText('1450')).toBeInTheDocument();
    expect(screen.getByText('1160')).toBeInTheDocument();
  });
});
