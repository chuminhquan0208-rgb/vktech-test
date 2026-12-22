import { useState } from 'react';
import {
  Download,
  Printer,
  Send,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  UserCheck,
  Loader2,
} from 'lucide-react';
import type { StudentSubmission, WorksheetData } from '../types.ts';
import { exportWorksheetDocx } from '../utils/docxExporter.ts';
import {
  getLocalDateString,
  getSavedWebhookUrl,
  postSubmissionWithRetry,
  saveSubmissionToLocalStorage,
} from '../utils/submissionStore.ts';

interface StudentWorksheetViewProps {
  worksheet: WorksheetData | null;
  webhookUrl?: string;
  onSaveLocalSubmission?: (sub: StudentSubmission) => void;
  onExitToLecturer?: () => void;
}

export default function StudentWorksheetView({
  worksheet,
  webhookUrl,
  onSaveLocalSubmission,
  onExitToLecturer,
}: StudentWorksheetViewProps) {
  const [fullName, setFullName] = useState('');
  const [studentId, setStudentId] = useState('');
  const [className, setClassName] = useState(worksheet?.className || '');
  const [taskAnswers, setTaskAnswers] = useState<Record<number, string>>({});
  const [resultSummary, setResultSummary] = useState('');
  const [formError, setFormError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'sent' | 'error'>('idle');
  const [exporting, setExporting] = useState(false);

  if (!worksheet) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-8 text-center space-y-4">
          <AlertTriangle className="w-9 h-9 text-amber-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">
            Không tìm thấy Phiếu học tập này
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Mã đường dẫn có thể bị sai hoặc giảng viên chưa đồng bộ phiếu học tập lên máy chủ/Google Sheets. Vui lòng kiểm tra lại link hoặc liên hệ giảng viên.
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

  const tasks = Array.isArray(worksheet.tasks) ? worksheet.tasks : [];

  const handleDownloadDocx = async () => {
    setExporting(true);
    try {
      await exportWorksheetDocx(worksheet);
    } catch (err) {
      console.error('Student export worksheet docx error:', err);
    } finally {
      setExporting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !studentId.trim() || !className.trim()) {
      setFormError('Vui lòng nhập đầy đủ Họ và tên, Mã sinh viên và Lớp trước khi nộp phiếu.');
      return;
    }
    setFormError('');
    setSending(true);

    const exerciseAnswers: Record<number, string> = { ...taskAnswers };
    if (resultSummary.trim()) {
      exerciseAnswers[tasks.length] = `[Kết quả trình bày] ${resultSummary.trim()}`;
    }

    const submittedAt = new Date().toISOString();
    const examDate = getLocalDateString(submittedAt);
    const completedCount = Object.values(taskAnswers).filter((v) => v.trim().length > 0).length;
    const totalTasks = tasks.length;
    const score = totalTasks > 0 ? Number(((completedCount / totalTasks) * 10).toFixed(2)) : 0;

    const record: StudentSubmission = {
      id: `pht-${studentId.trim() || 'sv'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentId: studentId.trim(),
      fullName: fullName.trim(),
      className: className.trim(),
      ...(worksheet.subjectName ? { subjectName: worksheet.subjectName } : {}),
      quizTitle: `[Phiếu học tập] ${worksheet.lessonTitle}`,
      docType: 'Phiếu học tập',
      correctCount: completedCount,
      totalMcq: totalTasks,
      score,
      timeSpentSeconds: 0,
      tabLeaves: 0,
      submittedAt,
      examDate,
      source: 'local',
      exerciseAnswers,
    };

    const minDelay = new Promise<void>((resolve) => window.setTimeout(resolve, 1100));

    try {
      saveSubmissionToLocalStorage(record);
    } catch {
      // Ignore storage quota errors
    }
    if (onSaveLocalSubmission) {
      onSaveLocalSubmission(record);
    }

    const hook = (webhookUrl || getSavedWebhookUrl() || '').trim();
    if (hook) {
      const [result] = await Promise.all([
        postSubmissionWithRetry(hook, record),
        minDelay,
      ]);
      setCloudStatus(result.sent ? 'sent' : 'error');
    } else {
      await minDelay;
      setCloudStatus('idle');
    }

    setSending(false);
    setSubmitted(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-8 text-center space-y-5">
          <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900">Đã nộp Phiếu học tập</h1>
            <p className="text-sm text-slate-600">
              {fullName} · {studentId} · Lớp {className}
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-700 text-left space-y-1">
            <p>
              <span className="font-semibold text-slate-900">Bài học:</span> {worksheet.lessonTitle}
            </p>
            <p>
              <span className="font-semibold text-slate-900">Trạng thái:</span>{' '}
              {cloudStatus === 'sent'
                ? 'Đã gửi tự động về Google Sheets của giảng viên.'
                : cloudStatus === 'error'
                  ? 'Đã lưu trên trình duyệt này (chưa gửi được lên Google Sheets).'
                  : 'Đã lưu kết quả hoàn thành trên trình duyệt này.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={exporting}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-xl transition-colors"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Đang tải...' : 'Tải file Word (.docx)'}
            </button>
            <button
              type="button"
              onClick={() => setSubmitted(false)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors"
            >
              Xem / chỉnh lại bài làm
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 py-6 px-3 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Top utility bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-5 h-5 text-sky-700 shrink-0" />
            <span className="text-sm font-semibold text-slate-900 truncate">
              Phiếu học tập · Sinh viên
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              In / PDF
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Đang tải...' : 'Tải Word (.docx)'}
            </button>
          </div>
        </div>

        {/* Main worksheet card */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-8 space-y-6"
        >
          {/* Header */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-center pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                {worksheet.schoolName}
              </p>
            </div>
            <div>
              <h1 className="text-lg font-bold uppercase text-slate-900">PHIẾU HỌC TẬP</h1>
              <p className="text-xs italic text-slate-600 mt-0.5">
                Thời gian thực hiện: {worksheet.durationMinutes} phút
              </p>
            </div>
          </div>

          <div className="space-y-1 text-sm text-slate-800">
            <p>
              <span className="font-semibold">Môn học / Mô-đun:</span> {worksheet.subjectName}
            </p>
            <p>
              <span className="font-semibold">Bài học:</span> {worksheet.lessonTitle}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600 pt-1">
              {worksheet.className && <span>Lớp: {worksheet.className}</span>}
              {worksheet.teacherName && <span>Giảng viên: {worksheet.teacherName}</span>}
              <span>{worksheet.dateText}</span>
            </div>
          </div>

          {/* Student identification */}
          <section className="p-4 bg-sky-50/60 border border-sky-200 rounded-xl space-y-3 no-print">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-900 uppercase tracking-wide">
              <UserCheck className="w-4 h-4 text-sky-700" />
              Thông tin sinh viên làm bài
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Họ và tên *</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Mã sinh viên *</label>
                <input
                  type="text"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="VD: SV24001"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Lớp *</label>
                <input
                  type="text"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder="VD: CĐN24A"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>
            </div>
          </section>

          {/* I. Mục tiêu */}
          {Array.isArray(worksheet.objectives) && worksheet.objectives.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
                I. Mục tiêu học tập
              </h2>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-800">
                {worksheet.objectives.map((obj, idx) => (
                  <li key={idx}>{obj}</li>
                ))}
              </ul>
            </section>
          )}

          {/* II. Chuẩn bị */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              II. Chuẩn bị
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-800">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <p className="font-semibold text-xs uppercase text-slate-600">
                  Dụng cụ / Tài liệu
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs sm:text-sm">
                  {(worksheet.preparation?.materials || []).map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <p className="font-semibold text-xs uppercase text-slate-600">
                  Hướng dẫn &amp; An toàn
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs sm:text-sm">
                  {(worksheet.preparation?.guide || []).map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* III. Nhiệm vụ học tập (có ô nhập câu trả lời trực tiếp) */}
          <section className="space-y-4">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              III. Tiến trình nhiệm vụ học tập
            </h2>
            <div className="space-y-4">
              {tasks.map((task, idx) => (
                <div
                  key={idx}
                  className="p-4 border border-slate-200 rounded-xl space-y-3 bg-white"
                >
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-sky-700">
                      Nhiệm vụ {idx + 1} · {task.stage}
                    </span>
                    <h3 className="text-sm font-bold text-slate-900">{task.title}</h3>
                    <p className="text-sm text-slate-700 leading-relaxed">{task.instructions}</p>
                  </div>

                  {Array.isArray(task.questions) && task.questions.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-sm text-slate-800">
                      {task.questions.map((q, qi) => (
                        <li key={qi}>{q}</li>
                      ))}
                    </ul>
                  )}

                  {task.expectedOutput && (
                    <p className="text-xs italic text-slate-600">
                      Sản phẩm dự kiến: {task.expectedOutput}
                    </p>
                  )}

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600">
                      Câu trả lời / Ghi chú thực hiện của sinh viên
                    </label>
                    <textarea
                      rows={4}
                      value={taskAnswers[idx] || ''}
                      onChange={(e) =>
                        setTaskAnswers((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder="Nhập câu trả lời hoặc kết quả thực hiện nhiệm vụ này..."
                      className="w-full p-3 text-sm bg-slate-50 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* IV. Không gian trình bày kết quả */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              IV. Kết quả tổng hợp / Báo cáo
            </h2>
            {Array.isArray(worksheet.presentationPrompts) &&
              worksheet.presentationPrompts.length > 0 && (
                <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 italic">
                  {worksheet.presentationPrompts.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              )}
            <textarea
              rows={3}
              value={resultSummary}
              onChange={(e) => setResultSummary(e.target.value)}
              placeholder="Trình bày kết luận, bảng số liệu hoặc tự nhận xét sau buổi học..."
              className="w-full p-3 text-sm bg-slate-50 focus:bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
            />
          </section>

          {formError && (
            <div className="flex items-start gap-2 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-100 no-print">
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={exporting}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl transition-colors"
            >
              <Download className="w-4 h-4" />
              Tải về Word (.docx)
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-xl transition-colors"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang lưu kết quả...
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Nộp phiếu học tập
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
