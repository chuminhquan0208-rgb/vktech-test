import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Download,
  RefreshCw,
  Upload,
  Search,
  Trash2,
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Calendar,
  Code2,
  Loader2,
  PlugZap,
  BookOpen,
  X,
} from 'lucide-react';
import type { StudentSubmission } from '../types.ts';
import {
  exportGradesCsvUtf8Bom,
  exportGradesXlsx,
  formatSubmittedAt,
  normalizeIncomingRow,
  parseImportedGradesFile,
} from '../utils/gradeExporter.ts';
import { formatVietnameseDuration } from '../utils/quizCodec.ts';
import {
  STORAGE_AUTO_REFRESH_KEY,
  fetchSubmissionsFromWebhook,
  getLocalDateString,
  inferDocType,
  loadAllSubmissionsFromLocalStorage,
  testWebhookConnection,
} from '../utils/submissionStore.ts';
import AppsScriptModal from './AppsScriptModal.tsx';
import ConfirmDialog from './ConfirmDialog.tsx';

interface StepGradesProps {
  submissions: StudentSubmission[];
  webhookUrl: string;
  onWebhookUrlChange: (url: string) => void;
  onMergeSubmissions: (incoming: StudentSubmission[]) => void;
  onDeleteSubmission: (target: StudentSubmission) => void;
  onDeleteFilteredSubmissions: (targets: StudentSubmission[]) => void;
  onClearSubmissions: () => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

type StatusFilter = 'all' | 'pass' | 'fail';

type DeleteModalState =
  | { type: 'none' }
  | { type: 'single'; record: StudentSubmission }
  | { type: 'filtered'; count: number }
  | { type: 'all'; count: number };

function getExamFilterLabel(s: StudentSubmission): string {
  const subj = (s.subjectName || '').trim();
  const title = (s.quizTitle || 'Bài kiểm tra').trim();
  return subj ? `${subj} — ${title}` : title;
}

export default function StepGrades({
  submissions,
  webhookUrl,
  onWebhookUrlChange,
  onMergeSubmissions,
  onDeleteSubmission,
  onDeleteFilteredSubmissions,
  onClearSubmissions,
  onNotify,
}: StepGradesProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [examFilter, setExamFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [syncMessage, setSyncMessage] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>({ type: 'none' });
  const [scriptModalOpen, setScriptModalOpen] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_AUTO_REFRESH_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const syncingRef = useRef(false);
  const autoSyncedOnOpenRef = useRef(false);

  // Persist auto-refresh toggle
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AUTO_REFRESH_KEY, String(autoRefresh));
    } catch {
      // ignore
    }
  }, [autoRefresh]);

  // Always reload latest localStorage records when tab opens so cross-tab submissions appear immediately
  useEffect(() => {
    try {
      const localFresh = loadAllSubmissionsFromLocalStorage();
      if (localFresh.length > 0) {
        onMergeSubmissions(localFresh);
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const performSync = useCallback(
    async (silent = false) => {
      if (syncingRef.current) return;
      const trimmed = webhookUrl.trim();
      if (!trimmed) {
        if (!silent) {
          setSyncMessage('');
          setSyncError('Chưa gắn Webhook — đang hiện dữ liệu cục bộ trên máy này.');
        }
        return;
      }

      syncingRef.current = true;
      setIsSyncing(true);
      if (!silent) {
        setSyncError('');
        setSyncMessage('Đang đồng bộ...');
      }

      try {
        const result = await fetchSubmissionsFromWebhook(trimmed);
        if (!result.ok) {
          setSyncMessage('');
          setSyncError(result.error || 'Không thể đồng bộ dữ liệu từ Google Sheets.');
          return;
        }
        setSyncError('');
        const incoming = result.rows
          .map((row) => normalizeIncomingRow(row, 'webhook'))
          .filter((x): x is StudentSubmission => x !== null);

        const timeLabel = new Date().toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastSyncedAt(timeLabel);

        if (incoming.length > 0) {
          onMergeSubmissions(incoming);
        }
        const statusText = `Đã đồng bộ ${incoming.length} bài nộp`;
        setSyncMessage(statusText);

        if (!silent) {
          if (incoming.length === 0) {
            onNotify('Đã đồng bộ: Google Sheets chưa có bài nộp mới nào.', 'info');
          } else {
            onNotify(`Đã đồng bộ ${incoming.length} bài nộp từ Google Sheets.`, 'success');
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Lỗi kết nối khi đồng bộ Google Sheets.';
        setSyncMessage('');
        setSyncError(msg);
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [webhookUrl, onMergeSubmissions, onNotify],
  );

  // Auto-sync once every time lecturer opens tab "03. Tổng kết điểm lớp"
  useEffect(() => {
    if (autoSyncedOnOpenRef.current) return;
    if (webhookUrl.trim()) {
      autoSyncedOnOpenRef.current = true;
      void performSync(false);
    }
  }, [webhookUrl, performSync]);

  // Auto-refresh polling every 15 seconds when enabled
  useEffect(() => {
    if (!autoRefresh || !webhookUrl.trim()) return;
    const timer = window.setInterval(() => {
      void performSync(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, webhookUrl, performSync]);

  // Unique subject / exam filter options
  const examOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of submissions) {
      const label = getExamFilterLabel(s);
      if (!map.has(label)) {
        map.set(label, label);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [submissions]);

  // Filter by examDate + exam/subject + search first (drives KPIs and status tab counts)
  const baseFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return submissions.filter((s) => {
      const ymd = s.examDate || getLocalDateString(s.submittedAt);
      if (dateFilter && ymd !== dateFilter) return false;
      if (examFilter !== 'all' && getExamFilterLabel(s) !== examFilter) return false;
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.studentId.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q) ||
        (s.subjectName || '').toLowerCase().includes(q) ||
        s.quizTitle.toLowerCase().includes(q)
      );
    });
  }, [submissions, searchQuery, examFilter, dateFilter]);

  const filtered = useMemo(() => {
    return baseFiltered.filter((s) => {
      if (statusFilter === 'pass' && s.score < 5) return false;
      if (statusFilter === 'fail' && s.score >= 5) return false;
      return true;
    });
  }, [baseFiltered, statusFilter]);

  // KPI cards always reflect active filters
  const stats = useMemo(() => {
    const count = baseFiltered.length;
    if (count === 0) {
      return { count: 0, avg: 0, max: 0, min: 0, passRate: 0, passed: 0 };
    }
    const scores = baseFiltered.map((s) => s.score);
    const avg = scores.reduce((a, b) => a + b, 0) / count;
    const max = Math.max(...scores);
    const min = Math.min(...scores);
    const passed = scores.filter((sc) => sc >= 5).length;
    const passRate = (passed / count) * 100;
    return { count, avg, max, min, passRate, passed };
  }, [baseFiltered]);

  const hasActiveFilter = Boolean(searchQuery.trim() || examFilter !== 'all' || dateFilter || statusFilter !== 'all');

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await parseImportedGradesFile(file);
      if (imported.length === 0) {
        onNotify('Không tìm thấy dòng điểm hợp lệ trong file đã chọn.', 'error');
        return;
      }
      onMergeSubmissions(imported);
      onNotify(`Đã nhập thành công ${imported.length} bản ghi điểm từ ${file.name}.`, 'success');
    } catch {
      onNotify('Không thể đọc file. Hãy chọn đúng định dạng .csv, .json hoặc .xlsx.', 'error');
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setTestFeedback(null);
    setSyncError('');
    try {
      const res = await testWebhookConnection(webhookUrl);
      setTestFeedback(res);
      onNotify(res.message, res.ok ? 'success' : 'error');
    } catch {
      const fallback = {
        ok: false,
        message: "Không kết nối được — vui lòng kiểm tra lại quyền truy cập 'Bất kỳ ai (Anyone)'",
      };
      setTestFeedback(fallback);
      onNotify(fallback.message, 'error');
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleConfirmDelete = () => {
    if (deleteModal.type === 'single') {
      onDeleteSubmission(deleteModal.record);
      onNotify(`Đã xóa bài nộp của ${deleteModal.record.fullName}.`, 'info');
    } else if (deleteModal.type === 'filtered') {
      onDeleteFilteredSubmissions(filtered);
      onNotify(`Đã xóa ${filtered.length} bài nộp đang lọc.`, 'info');
      if (statusFilter !== 'all') setStatusFilter('all');
    } else if (deleteModal.type === 'all') {
      onClearSubmissions();
      setDateFilter('');
      setExamFilter('all');
      setSearchQuery('');
      setStatusFilter('all');
      onNotify('Đã xóa toàn bộ bài nộp trong bảng tổng kết.', 'info');
    }
    setDeleteModal({ type: 'none' });
  };

  const hasWebhook = Boolean(webhookUrl.trim());
  const exportLabel = dateFilter ? `BangDiem_VKTECH_${dateFilter}` : 'BangDiem_VKTECH_QuizLab';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            03. Tổng kết điểm lớp
          </h1>
          <p className="text-sm text-slate-600">
            Tự động đồng bộ từ Google Sheets Webhook, lọc theo môn học / ngày kiểm tra, xóa linh hoạt và xuất Excel (.xlsx) / CSV (UTF-8).
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              if (filtered.length === 0) {
                onNotify('Chưa có dữ liệu điểm để xuất.', 'info');
                return;
              }
              exportGradesCsvUtf8Bom(filtered, exportLabel);
              onNotify('Đã xuất file CSV chuẩn UTF-8 (mở tốt trên Excel).', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Xuất CSV (UTF-8)
          </button>

          <button
            type="button"
            onClick={() => {
              if (filtered.length === 0) {
                onNotify('Chưa có dữ liệu điểm để xuất.', 'info');
                return;
              }
              exportGradesXlsx(filtered, exportLabel);
              onNotify('Đã xuất file tổng kết Excel (.xlsx).', 'success');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Xuất file tổng kết Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Stat Cards (5 KPIs dynamically reflecting active filters) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Tổng số bài nộp</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{stats.count}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Điểm trung bình</p>
          <p className="text-2xl font-bold text-sky-700 tabular-nums">
            {stats.count > 0 ? stats.avg.toFixed(2) : '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Điểm cao nhất</p>
          <p className="text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.count > 0 ? stats.max.toFixed(2) : '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Điểm thấp nhất</p>
          <p className="text-2xl font-bold text-slate-800 tabular-nums">
            {stats.count > 0 ? stats.min.toFixed(2) : '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1 col-span-2 sm:col-span-1">
          <p className="text-xs font-medium text-slate-500">Tỷ lệ đạt (&gt;= 5.0)</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {stats.count > 0 ? `${stats.passRate.toFixed(1)}%` : '—'}
          </p>
        </div>
      </div>

      {/* Sync, Import & Delete Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-medium text-slate-700">
              URL Google Apps Script Webhook (dùng chung với màn hình Tạo link / QR)
            </label>
            <button
              type="button"
              onClick={() => setScriptModalOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5" />
              Lấy mã Google Sheets
            </button>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="flex-1 flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => {
                  setTestFeedback(null);
                  onWebhookUrlChange(e.target.value);
                }}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600 focus:bg-white"
              />
              <button
                type="button"
                onClick={() => void handleTestWebhook()}
                disabled={testingWebhook}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {testingWebhook ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" />
                )}
                Kiểm tra kết nối
              </button>
              <button
                type="button"
                onClick={() => void performSync(false)}
                disabled={isSyncing}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                {isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,.xlsx,.xls"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Import .csv / .json
              </button>

              {hasActiveFilter && filtered.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDeleteModal({ type: 'filtered', count: filtered.length })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa các bài đang lọc ({filtered.length})
                </button>
              )}

              {submissions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDeleteModal({ type: 'all', count: submissions.length })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa tất cả
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Auto-refresh toggle & clear sync state */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none text-slate-700 font-medium">
            <button
              type="button"
              role="switch"
              aria-checked={autoRefresh}
              onClick={() => setAutoRefresh((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
                autoRefresh ? 'bg-sky-700' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  autoRefresh ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
            <span>Tự động làm mới (15 giây/lần)</span>
          </label>

          <div className="tabular-nums">
            {isSyncing ? (
              <span className="inline-flex items-center gap-1.5 text-sky-700 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Đang đồng bộ...
              </span>
            ) : !hasWebhook ? (
              <span className="text-amber-700 font-medium">
                Chưa gắn Webhook — đang hiện dữ liệu cục bộ trên máy này
              </span>
            ) : syncMessage ? (
              <span className="text-emerald-700 font-medium">
                {syncMessage}
                {lastSyncedAt ? ` · lúc ${lastSyncedAt}` : ''}
              </span>
            ) : (
              <span className="text-slate-500">
                Sẵn sàng đồng bộ tự động từ Google Sheets.
              </span>
            )}
          </div>
        </div>

        {testFeedback && (
          <div
            className={`flex items-start gap-2 px-3 py-2 rounded-lg border text-xs font-medium ${
              testFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {testFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            )}
            <span>{testFeedback.message}</span>
          </div>
        )}

        {syncError && (
          <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{syncError}</span>
          </div>
        )}

        {/* Filter & Search Row */}
        <div className="flex flex-col gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-col md:flex-row md:items-center gap-2.5 flex-wrap">
            {/* Search */}
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm họ tên, mã SV, lớp..."
                className="w-full pl-9 pr-8 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Filter by Subject / Exam title */}
            <div className="relative inline-flex items-center min-w-[200px] max-w-full sm:max-w-xs">
              <BookOpen className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
              <select
                value={examFilter}
                onChange={(e) => setExamFilter(e.target.value)}
                aria-label="Lọc theo Môn học / Tên bài"
                className="w-full pl-8 pr-7 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600 truncate"
              >
                <option value="all">Tất cả môn học / tên bài</option>
                {examOptions.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter by Exam Date (<input type="date" /> + "Tất cả ngày") */}
            <div className="inline-flex items-center gap-1.5">
              <div className="relative inline-flex items-center">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Lọc theo ngày kiểm tra"
                  className="pl-8 pr-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  !dateFilter
                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Tất cả ngày
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { key: 'all', label: `Tất cả (${baseFiltered.length})` },
                  { key: 'pass', label: `Đạt (${stats.passed})` },
                  { key: 'fail', label: `Chưa đạt (${stats.count - stats.passed})` },
                ] as Array<{ key: StatusFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap ${
                    statusFilter === tab.key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setExamFilter('all');
                  setDateFilter('');
                  setStatusFilter('all');
                }}
                className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
              >
                Đặt lại bộ lọc
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2">
            <p className="text-base font-semibold text-slate-900">
              {submissions.length === 0
                ? 'Chưa có bài nộp nào trong bảng điểm'
                : 'Không có bài nộp nào khớp bộ lọc hiện tại'}
            </p>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {submissions.length === 0
                ? 'Khi sinh viên mở link hoặc quét mã QR và nhấn Nộp bài, dữ liệu sẽ tự động gửi về Google Sheets Webhook và hiển thị tại đây.'
                : 'Hãy bấm "Tất cả ngày", "Đặt lại bộ lọc" hoặc xóa từ khóa tìm kiếm để xem toàn bộ danh sách.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-3 text-center w-12">STT</th>
                  <th className="py-3 px-3 whitespace-nowrap">Mã SV</th>
                  <th className="py-3 px-3 whitespace-nowrap">Họ và tên</th>
                  <th className="py-3 px-3 whitespace-nowrap">Lớp</th>
                  <th className="py-3 px-3 whitespace-nowrap">Môn / Bài kiểm tra</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Số câu đúng</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Điểm</th>
                  <th className="py-3 px-3 whitespace-nowrap">Thời gian làm</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Rời tab</th>
                  <th className="py-3 px-3 whitespace-nowrap">Thời điểm nộp</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap w-14">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s, idx) => {
                  const passed = s.score >= 5;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3 text-center text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {s.studentId}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                        <span>{s.fullName}</span>
                        {inferDocType(s) === 'Phiếu học tập' && (
                          <span className="ml-1.5 text-[10px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5">
                            PHT
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {s.className}
                      </td>
                      <td className="py-2.5 px-3 max-w-[220px]">
                        <p className="text-xs font-medium text-slate-800 truncate" title={s.quizTitle}>
                          {s.quizTitle}
                        </p>
                        {s.subjectName && (
                          <p className="text-[11px] text-slate-500 truncate" title={s.subjectName}>
                            {s.subjectName}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums text-slate-700 whitespace-nowrap">
                        {s.totalMcq > 0 ? `${s.correctCount}/${s.totalMcq}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            passed ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {passed ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5" />
                          )}
                          {s.score.toFixed(2)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                        {formatVietnameseDuration(s.timeSpentSeconds)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-center tabular-nums whitespace-nowrap ${
                          s.tabLeaves >= 3
                            ? 'text-red-700 font-semibold'
                            : s.tabLeaves > 0
                              ? 'text-amber-700 font-medium'
                              : 'text-slate-500'
                        }`}
                      >
                        {s.tabLeaves}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatSubmittedAt(s.submittedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDeleteModal({ type: 'single', record: s })}
                          title="Xóa bài nộp này"
                          aria-label={`Xóa bài nộp của ${s.fullName}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AppsScriptModal
        open={scriptModalOpen}
        onClose={() => setScriptModalOpen(false)}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={deleteModal.type !== 'none'}
        title={
          deleteModal.type === 'single'
            ? 'Xác nhận xóa bài nộp'
            : deleteModal.type === 'filtered'
              ? `Xóa ${deleteModal.count} bài đang lọc?`
              : deleteModal.type === 'all'
                ? `Xóa tất cả ${deleteModal.count} bài nộp?`
                : ''
        }
        description={
          deleteModal.type === 'single'
            ? `Bạn có chắc muốn xóa bài nộp của "${deleteModal.record.fullName}" (${deleteModal.record.studentId})? Bản ghi sẽ bị xóa khỏi máy này và không tự hiện lại khi đồng bộ Google Sheets.`
            : deleteModal.type === 'filtered'
              ? `Thao tác này sẽ xóa toàn bộ ${deleteModal.count} bài nộp khớp bộ lọc hiện tại khỏi bảng điểm trên máy này và gửi yêu cầu xóa tới Google Sheets (nếu đã gắn Webhook).`
              : deleteModal.type === 'all'
                ? `Thao tác này sẽ xóa toàn bộ ${deleteModal.count} bài nộp trong bảng tổng kết điểm trên máy này và gửi yêu cầu làm sạch tới Google Sheets (nếu đã gắn Webhook). Bạn không thể hoàn tác.`
                : ''
        }
        confirmLabel={
          deleteModal.type === 'all' ? 'Xóa tất cả' : 'Xác nhận xóa'
        }
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteModal({ type: 'none' })}
      />
    </div>
  );
}
