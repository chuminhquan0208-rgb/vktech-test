export type LecturerStep = 'setup' | 'preview' | 'grades' | 'history';

export type MaterialType = 'worksheet' | 'quiz';
export type QuizFormat = 'mcq' | 'mixed' | 'exercise';
export type BloomLevel = 'easy' | 'medium' | 'hard' | 'synthesis';
export type ScopeType = 'lesson' | 'chapter';

export interface UploadedDocMeta {
  id: string;
  name: string;
  size: number;
  role: 'plan' | 'syllabus';
  mimeType: string;
  extension: string;
}

export interface LessonItem {
  id: string;
  title: string;
  objectives: string[];
  topics: string[];
}

export interface ChapterItem {
  id: string;
  title: string;
  lessons: LessonItem[];
}

export interface ExtractedAdminInfo {
  schoolName: string;
  teacherName: string;
  className: string;
}

export interface ParsedCurriculum {
  subjectName: string;
  chapters: ChapterItem[];
  sourceContextId: string;
  adminInfo?: ExtractedAdminInfo;
}

export interface GenerationConfig {
  scopeType: ScopeType;
  selectedChapterId: string;
  selectedLessonId: string;
  materialType: MaterialType;
  durationMinutes: number;
  bloomLevel: BloomLevel;
  quizFormat: QuizFormat;
  mcqCount: number;
  exerciseCount: number;
  mcqWeight: number;
  exerciseWeight: number;
  schoolName: string;
  className: string;
  teacherName: string;
  customSubject: string;
  customLesson: string;
}

export interface WorksheetTask {
  stage: 'Khám phá' | 'Vận dụng' | 'Tự đánh giá';
  title: string;
  instructions: string;
  questions: string[];
  expectedOutput: string;
}

export interface WorksheetData {
  kind: 'worksheet';
  schoolName: string;
  subjectName: string;
  lessonTitle: string;
  className: string;
  durationMinutes: number;
  dateText: string;
  teacherName: string;
  objectives: string[];
  preparation: {
    materials: string[];
    guide: string[];
  };
  tasks: WorksheetTask[];
  presentationPrompts: string[];
  teacherFeedbackGuide: string;
}

export interface McqQuestion {
  id: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  bloomTag: string;
}

export interface ExerciseQuestion {
  id: string;
  title: string;
  prompt: string;
  points: number;
  rubric: string[];
  sampleAnswer: string;
  bloomTag: string;
}

export interface QuizData {
  kind: 'quiz';
  title: string;
  subjectName: string;
  lessonTitle: string;
  durationMinutes: number;
  totalPoints: number;
  quizFormat: QuizFormat;
  mcqWeight: number;
  exerciseWeight: number;
  mcqs: McqQuestion[];
  exercises: ExerciseQuestion[];
  schoolName: string;
  teacherName: string;
  className: string;
}

export type GeneratedMaterial = WorksheetData | QuizData;

export interface DistributionSettings {
  durationMinutes: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showScoreImmediately: boolean;
  webhookUrl: string;
  publicAppUrl: string;
}

export interface CompactMcqItem {
  c: string; // cau_hoi
  o: [string, string, string, string]; // [A, B, C, D]
  a: number; // chi_so_dap_an_dung (0..3)
}

export interface StudentQuizPayload {
  t: string; // tieu_de
  s?: string; // mon_hoc
  m: number; // thoi_gian_phut
  w?: string; // webhook_url_neu_co
  q: CompactMcqItem[];
  ex?: Array<{ title: string; prompt: string; points: number }>;
}

export type DocTypeLabel = 'Phiếu học tập' | 'Bài kiểm tra';

export interface StudentSubmission {
  id: string;
  studentId: string;
  fullName: string;
  className: string;
  subjectName?: string;
  quizTitle: string;
  docType?: DocTypeLabel;
  correctCount: number;
  totalMcq: number;
  score: number;
  timeSpentSeconds: number;
  tabLeaves: number;
  submittedAt: string;
  examDate?: string; // YYYY-MM-DD
  source: 'local' | 'webhook' | 'import';
  answers?: Record<number, number>;
  exerciseAnswers?: Record<number, string>;
}

export interface SubmissionRecord {
  id: string;
  examTitle: string;
  subjectName?: string;
  docType: DocTypeLabel;
  studentId: string;
  studentName: string;
  className: string;
  correctCount: number;
  totalQuestions: number;
  score: number;
  durationSeconds: number;
  tabSwitchCount: number;
  answers: Record<string, number | string>;
  submittedAt: string; // ISO string
  examDate: string; // YYYY-MM-DD
  // Backward-compatible keys for existing Google Apps Script sheets
  fullName: string;
  quizTitle: string;
  totalMcq: number;
  timeSpentSeconds: number;
  tabLeaves: number;
  exerciseAnswers?: Record<number, string>;
}

export interface HistoryRecord {
  id: string;
  shortCode: string;
  docType: DocTypeLabel;
  subjectName: string;
  title: string;
  createdAt: string; // HH:mm DD/MM/YYYY
  createdIso: string; // ISO string for sorting
  createdDate: string; // YYYY-MM-DD
  durationMinutes: number;
  content: GeneratedMaterial;
}

export const BLOOM_LABELS: Record<BloomLevel, { label: string; desc: string }> = {
  easy: {
    label: 'Dễ (Nhận biết)',
    desc: 'Ghi nhớ, nêu định nghĩa, nhận diện thiết bị và quy trình cơ bản.',
  },
  medium: {
    label: 'Trung bình (Thông hiểu)',
    desc: 'Giải thích nguyên lý, so sánh, phân loại và mô tả thao tác.',
  },
  hard: {
    label: 'Khá (Vận dụng)',
    desc: 'Áp dụng quy trình kỹ thuật, tính toán và xử lý tình huống nghề.',
  },
  synthesis: {
    label: 'Tổng hợp (Bloom)',
    desc: 'Phối hợp hài hòa giữa Nhận biết, Thông hiểu, Vận dụng và Phân tích.',
  },
};
