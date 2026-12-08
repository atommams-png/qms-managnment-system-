export interface Admin {
  id: string;
  username: string;
  password: string;
}

export type QuestionType =
  | 'mcq'
  | 'mcq-image'
  | 'true-false'
  | 'reading-comprehension'
  | 'text-audio'
  | 'audio-text'
  | 'audio-audio';

export type RegistrationFieldType =
  | 'text'
  | 'number'
  | 'textarea'
  | 'select'
  | 'date'
  | 'file';

export interface CustomRegistrationField {
  id: string;
  label: string;
  type: RegistrationFieldType;
  placeholder?: string;
  required: boolean;
  options?: string[];
}

export interface CandidateCustomFieldFile {
  fileName: string;
  fileType: string;
  fileSize: number;
  dataUrl: string;
}

export interface CandidateCustomFieldValue {
  label: string;
  type: RegistrationFieldType;
  value: string | CandidateCustomFieldFile;
}

export interface ExamSettings {
  duration: number; // minutes
  marksPerQuestion: number;
  negativeMarks: number;
  showResult: boolean;
  randomOrder: boolean;
  fullscreenMode: boolean;
  tabSwitchDetection: boolean;
  maxTabSwitches: number;
  navigationPanel: boolean;
  questionTimer: number; // seconds, 0 = disabled
}

export interface Question {
  id: string;
  examId: string;
  type: QuestionType; // Question type
  text: string;
  imageUrl?: string; // Optional image for MCQ questions
  options: string[];
  optionImages?: string[]; // Optional images for options like MCQ with images
  correctAnswer: number; // index
  marks: number; // Marks allocated for this question
  negativeMarks?: number | null; // Optional override, fallback to exam settings when null/undefined
  section?: string; // Section name (e.g., "Python", "Java", "Reading Comprehension")
  passage?: string; // For reading comprehension questions
  passageGroupId?: string; // To group multiple questions with same passage
  audioUrl?: string; // Audio prompt for audio-text and audio-audio
  modelAnswer?: string; // Rubric or expected answer for AI grading
  maxDuration?: number; // Max candidate voice recording duration in seconds (default 60)
}

export interface Exam {
  id: string;
  name: string;
  code: string;
  settings: ExamSettings;
  registrationFields?: CustomRegistrationField[];
  questions: Question[];
  createdAt: string;
  isActive: boolean;
  startDateTime?: string;
  endDateTime?: string;
  questionCount?: number;
  candidateCount?: number;
  submittedCount?: number;
}

export type ExamAccessStatus = 'active' | 'not_started' | 'expired' | 'inactive' | 'invalid';

export interface Candidate {
  id: string;
  examId: string;
  name: string;
  email: string;
  phone: string;
  college: string;
  usn: string;
  department: string;
  section: string;
  customFields?: Record<string, CandidateCustomFieldValue>;
  deviceType?: string;
  deviceName?: string;
  deviceOs?: string;
  isDesktopMode?: boolean;
  deviceInfo?: any;
  registeredAt: string;
}

export interface CandidateAnswer {
  questionId: string;
  selectedAnswer: number | null;
  timeSpentSeconds?: number;
  textAnswer?: string;
  audioAnswer?: string;
  audioDurationSeconds?: number;
  audioListenCount?: number;
  audioAttemptCount?: number;
  evaluation?: {
    score: number;
    maxMarks: number;
    percentage: number;
    transcript?: string;
    feedback?: string;
    evaluationStatus: 'pending' | 'evaluated' | 'failed' | 'manual';
    evaluatedAt?: string;
  };
}

export interface ExamAttempt {
  id: string;
  candidateId: string;
  examId: string;
  answers: CandidateAnswer[];
  startedAt: string;
  submittedAt: string | null;
  updatedAt?: string | null;
  tabSwitches: number;
  isSubmitted: boolean;
  deviceType?: string;
  deviceName?: string;
  deviceOs?: string;
  isDesktopMode?: boolean;
  deviceInfo?: any;
  // Joined fields from candidates table
  candidateDeviceName?: string;
  candidateDeviceType?: string;
  candidateDeviceOs?: string;
  candidateIsDesktopMode?: boolean;
  candidateDeviceInfo?: any;
}

export interface ExamResult {
  attemptId: string;
  candidateId: string;
  examId: string;
  totalQuestions: number;
  correctAnswers: number;
  wrongAnswers: number;
  unanswered: number;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  deviceName?: string;
  deviceType?: string;
  deviceOs?: string;
  isDesktopMode?: boolean;
  deviceInfo?: any;
}

export interface TrackerExamSummary {
  id: string;
  name: string;
  code: string;
  duration: number;
  marksPerQuestion: number;
  negativeMarks: number;
  isActive: boolean;
  startDateTime?: string | null;
  endDateTime?: string | null;
  createdAt: string;
  questionCount: number;
}

export interface TrackerStudentRecord {
  candidateId: string;
  examId: string;
  examName: string;
  examCode: string;
  candidateName: string;
  email: string;
  phone: string;
  college: string;
  usn: string;
  department: string;
  section: string;
  registeredAt: string;
  attemptId: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  isSubmitted: boolean;
  tabSwitches: number;
  deviceName: string;
  deviceType: string;
  totalQuestions: number | null;
  correctAnswers: number | null;
  wrongAnswers: number | null;
  unanswered: number | null;
  totalMarks: number | null;
  obtainedMarks: number | null;
  percentage: number | null;
}

export interface AdminTrackerData {
  exams: TrackerExamSummary[];
  records: TrackerStudentRecord[];
}
