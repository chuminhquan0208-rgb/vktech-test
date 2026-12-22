import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Clock,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Send,
  Loader2,
} from 'lucide-react';
import type { StudentQuizPayload, StudentSubmission } from '../types.ts';
import { formatSeconds, formatVietnameseDuration } from '../utils/quizCodec.ts';
import {
  getLocalDateString,
  getSavedWebhookUrl,
  postSubmissionWithRetry,
  saveSubmissionToLocalStorage,
} from '../utils/submissionStore.ts';

interface StudentQuizViewProps {
  payload: StudentQuizPayload | null;
  mode: 'mobile' | 'desktop';
  onSaveLocalSubmission: (sub: StudentSubmission) => void;
  onExitToLecturer?: () => void;
}

const LETTERS = ['A', 'B', 'C', 'D'];

export default function StudentQuizView({
  payload,
  mode,
  onSaveLocalSubmission,
  onExitToLecturer,
}: StudentQuizViewProps) {
  const [phase, setPhase] = useState<'login' | 'doing' | 'result'>('login');
  const [fullName, setFullName] = useState('');
  const [studentId, setStudentId] = useState('');
  const [className, setClassName] = useState('');
  const [loginError, setLoginError] = useState('');

  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [exerciseAnswers, setExerciseAnswers] = useState<Record<number, string>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState<number>(0);
  const [tabLeaves, setTabLeaves] = useState(0);

  const [submission, setSubmission] = useState<StudentSubmission | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'sent' | 'no-webhook' | 'error'>('no-webhook');

  const submittedRef = useRef(false);

  const questions = payload?.q ?? [];
  const exercises = payload?.ex ?? [];
  const totalMcq = questions.length;
  const totalEx = exercises.length;

  const finalizeSubmit = useCallback(async () => {
    if (!payload || (totalMcq === 0 && totalEx === 0) || submittedRef.current) return;
    submittedRef.current = true;

    let correctCount = 0;
    questions.forEach((q, idx) => {
      if (answers[idx] === q.a) {
        correctCount += 1;
      }
    });

    const score = totalMcq > 0 ? Number(((correctCount / totalMcq) * 10).toFixed(2)) : 0;
    const timeSpentSeconds = Math.max(
      1,
      Math.round((Date.now() - (startedAt || Date.now())) / 1000),
    );
    const submittedAt = new Date().toISOString();
    const examDate = getLocalDateString(submittedAt);

    const record: StudentSubmission = {
      id: `${studentId.trim() || 'sv'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentId: studentId.trim(),
      fullName: fullName.trim(),
      className: className.trim(),
      ...(payload.s ? { subjectName: payload.s } : {}),
      quizTitle: payload.t,
      docType: 'Bài kiểm tra',
      correctCount,
      totalMcq,
      score,
      timeSpentSeconds,
      tabLeaves,
      submittedAt,
      examDate,
      source: 'local',
      answers: { ...answers },
      ...(totalEx > 0 ? { exerciseAnswers } : {}),
    };

    // Show "Đang lưu kết quả..." for at least ~1.1s so submission never cuts off prematurely
    setIsSubmitting(true);
    const minDelayPromise = new Promise<void>((resolve) => window.setTimeout(resolve, 1100));

    // 1. Always save locally first (vktech_submissions) so no submission is ever lost
    try {
      saveSubmissionToLocalStorage(record);
    } catch {
      // Ignore storage quota errors
    }
    onSaveLocalSubmission(record);

    // 2. Push to centralized Google Sheets Webhook if embedded (`w`) or saved locally
    const webhookUrl = (payload.w || getSavedWebhookUrl() || '').trim();
    const sendPromise = webhookUrl
      ? postSubmissionWithRetry(webhookUrl, record).catch(() => ({
          sent: false,
          attempts: 2,
          error: 'Lỗi mạng khi gửi Webhook.',
        }))
      : Promise.resolve({ sent: false, attempts: 0, error: '' });

    const [sendResult] = await Promise.all([sendPromise, minDelayPromise]);
    if (!webhookUrl) {
      setSyncStatus('no-webhook');
    } else if (sendResult.sent) {
      setSyncStatus('sent');
    } else {
      setSyncStatus('error');
    }

    setSubmission(record);
    setIsSubmitting(false);
    setPhase('result');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [
    payload,
    questions,
    totalMcq,
    totalEx,
    answers,
    exerciseAnswers,
    startedAt,
    studentId,
    fullName,
    className,
    tabLeaves,
    onSaveLocalSubmission,
  ]);

  // Countdown timer — auto-submits at 00:00
  useEffect(() => {
    if (phase !== 'doing') return;
    if (secondsLeft <= 0) {
      finalizeSubmit();
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, secondsLeft, finalizeSubmit]);

  // Gentle tab-leave counter
  useEffect(() => {
    if (phase !== 'doing') return;
    const handleVisibility = () => {
      if (document.hidden) {
        setTabLeaves((prev) => prev + 1);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [phase]);

  // Friendly fallback if link/code is missing or invalid
  if (!payload || (totalMcq === 0 && totalEx === 0)) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-8 text-center space-y-4">
          <AlertTriangle className="w-9 h-9 text-amber-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">
            Không thể mở bài kiểm tra này
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Dữ liệu bài kiểm tra trong đường dẫn hoặc mã QR bị trống, thiếu hoặc giải mã không thành công. Vui lòng quét lại mã QR mới nhất hoặc nhờ giảng viên gửi lại đường dẫn.
          </p>
          <button
            type="button"
            onClick={() => {
              if (onExitToLecturer) {
                onExitToLecturer();
              } else {
                window.location.hash = '';
              }
            }}
            className="inline-flex items-center justify-center px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-xl transition-colors"
          >
            Quay về trang chủ
          </button>
        </div>
      </div>
    );
  }

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !studentId.trim() || !className.trim()) {
      setLoginError('Vui lòng nhập đầy đủ Họ và tên, Mã sinh viên và Lớp trước khi bắt đầu.');
      return;
    }
    setLoginError('');
    submittedRef.current = false;
    setCurrentIdx(0);
    setAnswers({});
    setExerciseAnswers({});
    setTabLeaves(0);
    setStartedAt(Date.now());
    setSecondsLeft(Math.max(60, payload.m * 60));
    setPhase('doing');
  };

  const answeredCount = Object.keys(answers).length;
  const progressPct = totalMcq > 0 ? Math.round((answeredCount / totalMcq) * 100) : 0;

  // === MÀN HÌNH VÀO THI ===
  if (phase === 'login') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5 border-b border-slate-100 pb-4">
            <p className="text-xs font-semibold text-sky-700">VKTECH-QuizLab · Bài kiểm tra</p>
            <h1 className="text-xl font-bold text-slate-900 leading-snug">{payload.t}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 pt-1 tabular-nums">
              {totalMcq > 0 && <span>{totalMcq} câu trắc nghiệm</span>}
              {totalMcq > 0 && totalEx > 0 && <span aria-hidden="true">·</span>}
              {totalEx > 0 && <span>{totalEx} bài tập</span>}
              <span aria-hidden="true">·</span>
              <span>{payload.m} phút</span>
            </div>
          </div>

          <form onSubmit={handleStart} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1">
                Họ và tên <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="VD: Nguyễn Văn An"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">
                  Mã sinh viên <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="VD: SV24001"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1">
                  Lớp <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="VD: CĐN24A"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>
            </div>

            {loginError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[48px] py-3 px-4 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-xl transition-colors"
            >
              Bắt đầu làm bài
            </button>
          </form>

          {onExitToLecturer && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={onExitToLecturer}
                className="text-xs text-slate-500 hover:text-slate-800 underline"
              >
                Quay về trang giảng viên
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // === MÀN HÌNH KẾT QUẢ SAU KHI NỘP ===
  if (phase === 'result' && submission) {
    const score = Number(submission.score);
    const studentName = submission.fullName;

    let feedbackBoxClass = 'bg-amber-50 border-amber-300 text-amber-900';
    let feedbackContent: React.ReactNode = (
      <>Bạn đã hoàn thành bài kiểm tra của mình, bạn cần cố gắng ở những bài kiểm tra tiếp theo nhé</>
    );

    if (score >= 9) {
      feedbackBoxClass = 'bg-emerald-50 border-emerald-300 text-emerald-900';
      feedbackContent = (
        <>
          Chúc mừng bạn <strong className="font-bold">{studentName}</strong> đã hoàn thành xuất sắc bài kiểm tra của mình
        </>
      );
    } else if (score >= 7 && score < 9) {
      feedbackBoxClass = 'bg-sky-50 border-sky-300 text-sky-900';
      feedbackContent = (
        <>
          Chúc mừng bạn <strong className="font-bold">{studentName}</strong> đã hoàn thành tốt bài kiểm tra của mình
        </>
      );
    } else if (score >= 5 && score < 7) {
      feedbackBoxClass = 'bg-teal-50 border-teal-300 text-teal-900';
      feedbackContent = (
        <>
          Chúc mừng bạn <strong className="font-bold">{studentName}</strong> đã hoàn thành bài kiểm tra của mình
        </>
      );
    }

    return (
      <div className="min-h-screen bg-slate-50 py-8 px-4 flex items-center justify-center">
        <div className="w-full max-w-2xl mx-auto">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-2 border-b border-slate-100 pb-5">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h1 className="text-xl font-bold text-slate-900">Nộp bài thành công</h1>
              <p className="text-sm text-slate-600">{payload.t}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <p className="text-xs text-slate-500">Họ và tên</p>
                <p className="font-semibold text-slate-900 mt-0.5">{submission.fullName}</p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <p className="text-xs text-slate-500">Mã sinh viên</p>
                <p className="font-semibold text-slate-900 mt-0.5 font-mono">
                  {submission.studentId}
                </p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <p className="text-xs text-slate-500">Lớp</p>
                <p className="font-semibold text-slate-900 mt-0.5">{submission.className}</p>
              </div>
            </div>

            <div className="p-6 bg-sky-50 border border-sky-200 rounded-xl text-center space-y-2">
              <p className="text-xs font-medium text-sky-800">Tổng điểm (thang 10)</p>
              <p className="text-4xl font-bold text-sky-900 tabular-nums">
                {submission.score.toFixed(2)}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-sky-900 tabular-nums pt-1">
                <span>
                  Số câu đúng: <strong>{submission.correctCount}/{submission.totalMcq}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Thời gian làm bài:{' '}
                  <strong>{formatVietnameseDuration(submission.timeSpentSeconds)}</strong>
                </span>
              </div>
            </div>

            <div
              className={`px-5 py-4 rounded-xl border text-center text-sm sm:text-base leading-relaxed font-medium ${feedbackBoxClass}`}
            >
              {feedbackContent}
            </div>

            <p className="text-[11px] text-slate-400 text-right pt-1">
              {syncStatus === 'sent'
                ? 'Trạng thái đồng bộ: Đã gửi lên hệ thống'
                : syncStatus === 'no-webhook'
                  ? 'Trạng thái đồng bộ: Chưa có Webhook (đã lưu trên máy)'
                  : 'Trạng thái đồng bộ: Không gửi được Webhook (đã lưu trên máy)'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // === MÀN HÌNH LÀM BÀI ===
  const activeMcq = questions[currentIdx];
  const isLowTime = secondsLeft <= 120;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Sticky countdown header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-2.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">{payload.t}</p>
            <p className="text-xs text-slate-500 truncate tabular-nums">
              {fullName} · {className} · Đã làm {answeredCount}/{totalMcq} câu
            </p>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono text-sm font-semibold tabular-nums shrink-0 ${
              isLowTime
                ? 'bg-red-50 border-red-300 text-red-700'
                : 'bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            {formatSeconds(secondsLeft)}
          </div>
        </div>
        <div className="max-w-6xl mx-auto mt-2">
          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-600 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </header>

      {mode === 'desktop' ? (
        /* DESKTOP 2-COLUMN LAYOUT */
        <main className="flex-1 max-w-6xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8">
            {activeMcq && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                  <span className="font-semibold text-sky-700">
                    Câu {currentIdx + 1} / {totalMcq}
                  </span>
                  <span>Đã làm {answeredCount}/{totalMcq} câu</span>
                </div>

                <h2 className="text-lg font-semibold text-slate-900 leading-relaxed">
                  {activeMcq.c}
                </h2>

                <div className="space-y-3">
                  {activeMcq.o.map((optText, oi) => {
                    const selected = answers[currentIdx] === oi;
                    return (
                      <button
                        key={oi}
                        type="button"
                        onClick={() =>
                          setAnswers((prev) => ({ ...prev, [currentIdx]: oi }))
                        }
                        className={`w-full min-h-[54px] px-4 py-3 text-left rounded-xl border transition-all flex items-start gap-3 ${
                          selected
                            ? 'border-sky-600 bg-sky-50 text-sky-950 ring-1 ring-sky-600'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                            selected ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {LETTERS[oi]}
                        </span>
                        <span className="text-sm leading-relaxed pt-0.5">{optText}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={currentIdx === 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Câu trước
                  </button>
                  <button
                    type="button"
                    disabled={currentIdx === totalMcq - 1}
                    onClick={() => setCurrentIdx((i) => Math.min(totalMcq - 1, i + 1))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Câu tiếp
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {totalEx > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
                  {totalMcq > 0 ? 'Phần II. ' : ''}Bài tập tình huống / Thực hành
                </h2>
                {exercises.map((ex, ei) => (
                  <div key={ei} className="space-y-2 pt-2 border-t border-slate-100 first:border-t-0 first:pt-0">
                    <p className="text-sm font-semibold text-slate-900">
                      Bài {ei + 1} ({ex.points} điểm): {ex.title}
                    </p>
                    <p className="text-sm text-slate-700 leading-relaxed">{ex.prompt}</p>
                    <textarea
                      rows={4}
                      value={exerciseAnswers[ei] || ''}
                      onChange={(e) =>
                        setExerciseAnswers((prev) => ({ ...prev, [ei]: e.target.value }))
                      }
                      placeholder="Nhập bài làm / cách giải của sinh viên..."
                      className="w-full p-3 text-sm bg-slate-50 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-24 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                <span>Bảng lưới số câu</span>
                <span className="tabular-nums">
                  {answeredCount}/{totalMcq}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {questions.map((_, qi) => {
                  const isCurrent = qi === currentIdx;
                  const isDone = answers[qi] !== undefined;
                  return (
                    <button
                      key={qi}
                      type="button"
                      onClick={() => setCurrentIdx(qi)}
                      className={`h-10 rounded-lg text-xs font-semibold tabular-nums border transition-colors ${
                        isCurrent
                          ? 'border-sky-600 bg-sky-700 text-white'
                          : isDone
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {qi + 1}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={finalizeSubmit}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-sky-500 disabled:cursor-wait rounded-xl transition-colors"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang lưu kết quả...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  {totalMcq > 0 ? `Nộp bài (${answeredCount}/${totalMcq})` : 'Nộp bài'}
                </>
              )}
            </button>

            {tabLeaves > 0 && (
              <p className="text-xs text-amber-700 text-center tabular-nums">
                Ghi nhận {tabLeaves} lần chuyển khỏi màn hình làm bài.
              </p>
            )}
          </aside>
        </main>
      ) : (
        /* MOBILE 1-COLUMN TOUCH LAYOUT */
        <main className="flex-1 max-w-lg w-full mx-auto p-4 pb-12 space-y-4">
          {questions.map((q, qi) => (
            <div
              key={qi}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
            >
              <p className="text-sm font-semibold text-slate-900 leading-relaxed">
                <span className="text-sky-700 tabular-nums">Câu {qi + 1}.</span> {q.c}
              </p>
              <div className="space-y-2.5">
                {q.o.map((optText, oi) => {
                  const selected = answers[qi] === oi;
                  return (
                    <button
                      key={oi}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [qi]: oi }))}
                      className={`w-full min-h-[52px] px-4 py-3 text-left rounded-xl border flex items-start gap-3 transition-colors ${
                        selected
                          ? 'border-sky-600 bg-sky-50 text-sky-950 ring-1 ring-sky-600'
                          : 'border-slate-200 bg-slate-50/40 text-slate-800 active:bg-slate-100'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                          selected
                            ? 'bg-sky-700 text-white'
                            : 'bg-white border border-slate-300 text-slate-700'
                        }`}
                      >
                        {LETTERS[oi]}
                      </span>
                      <span className="text-sm leading-snug pt-0.5">{optText}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {totalEx > 0 && (
            <div className="space-y-3">
              {exercises.map((ex, ei) => (
                <div
                  key={ei}
                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    Bài {ei + 1} ({ex.points} điểm): {ex.title}
                  </p>
                  <p className="text-sm text-slate-700 leading-relaxed">{ex.prompt}</p>
                  <textarea
                    rows={4}
                    value={exerciseAnswers[ei] || ''}
                    onChange={(e) =>
                      setExerciseAnswers((prev) => ({ ...prev, [ei]: e.target.value }))
                    }
                    placeholder="Nhập bài làm của sinh viên..."
                    className="w-full p-3 text-sm bg-slate-50 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                  />
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={isSubmitting}
            onClick={finalizeSubmit}
            className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-sky-500 disabled:cursor-wait rounded-xl transition-colors"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang lưu kết quả...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                {totalMcq > 0 ? `Nộp bài (${answeredCount}/${totalMcq} câu)` : 'Nộp bài'}
              </>
            )}
          </button>
        </main>
      )}
      {isSubmitting && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl px-6 py-5 shadow-xl flex items-center gap-3 text-slate-900">
            <Loader2 className="w-5 h-5 animate-spin text-sky-700 shrink-0" />
            <div className="text-sm font-semibold">Đang lưu kết quả...</div>
          </div>
        </div>
      )}
    </div>
  );
}
