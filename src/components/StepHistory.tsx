import { useMemo, useState } from 'react';
import {
  FileText,
  ClipboardCheck,
  QrCode,
  Trash2,
  Calendar,
  BookOpen,
  Clock,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import type { DocTypeLabel, HistoryRecord } from '../types.ts';
import ConfirmDialog from './ConfirmDialog.tsx';

interface StepHistoryProps {
  history: HistoryRecord[];
  onOpenPreview: (record: HistoryRecord) => void;
  onOpenQrShare: (record: HistoryRecord) => void;
  onDeleteRecord: (id: string) => void;
  onClearAll: () => void;
  onGoToSetup: () => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

type TypeFilter = 'all' | DocTypeLabel;

export default function StepHistory({
  history,
  onOpenPreview,
  onOpenQrShare,
  onDeleteRecord,
  onClearAll,
  onGoToSetup,
  onNotify,
}: StepHistoryProps) {
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pendingDelete, setPendingDelete] = useState<HistoryRecord | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const subjectOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of history) {
      if (item.subjectName?.trim()) set.add(item.subjectName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [history]);

  const counts = useMemo(() => {
    let worksheets = 0;
    let quizzes = 0;
    for (const item of history) {
      if (item.docType === 'Phiếu học tập') worksheets += 1;
      else quizzes += 1;
    }
    return { total: history.length, worksheets, quizzes };
  }, [history]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return history.filter((item) => {
      if (typeFilter !== 'all' && item.docType !== typeFilter) return false;
      if (subjectFilter !== 'all' && item.subjectName !== subjectFilter) return false;
      if (dateFilter && item.createdDate !== dateFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q)
      );
    });
  }, [history, typeFilter, subjectFilter, dateFilter, searchQuery]);

  const hasActiveFilter = Boolean(
    subjectFilter !== 'all' || dateFilter || typeFilter !== 'all' || searchQuery.trim(),
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Lịch sử lưu vết
          </h1>
          <p className="text-sm text-slate-600">
            Tự động lưu lại mọi Phiếu học tập và Bài kiểm tra đã tạo để mở lại, xuất Word hoặc lấy link / mã QR bất cứ lúc nào.
          </p>
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmClearAll(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            Xóa toàn bộ lịch sử
          </button>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên bài, môn học hoặc mã ngắn..."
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

          <div className="relative inline-flex items-center min-w-[200px] max-w-full sm:max-w-xs">
            <BookOpen className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Lọc theo Môn học"
              className="w-full pl-8 pr-7 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600 truncate"
            >
              <option value="all">Tất cả môn học</option>
              {subjectOptions.map((subj) => (
                <option key={subj} value={subj}>
                  {subj}
                </option>
              ))}
            </select>
          </div>

          <div className="inline-flex items-center gap-1.5">
            <div className="relative inline-flex items-center">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Lọc theo ngày tạo"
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

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg">
            {(
              [
                { key: 'all', label: `Tất cả (${counts.total})` },
                { key: 'Phiếu học tập', label: `Phiếu học tập (${counts.worksheets})` },
                { key: 'Bài kiểm tra', label: `Bài kiểm tra (${counts.quizzes})` },
              ] as Array<{ key: TypeFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTypeFilter(tab.key)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap ${
                  typeFilter === tab.key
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
                setSubjectFilter('all');
                setDateFilter('');
                setTypeFilter('all');
                setSearchQuery('');
              }}
              className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
            >
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      </div>

      {/* History List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center space-y-3">
          <FolderOpen className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-base font-semibold text-slate-900">
            {history.length === 0
              ? 'Chưa có học liệu nào trong lịch sử lưu vết'
              : 'Không tìm thấy mục lịch sử khớp bộ lọc'}
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {history.length === 0
              ? 'Mỗi khi bạn tạo xong một Phiếu học tập hoặc Bài kiểm tra ở bước 01, hệ thống sẽ tự động lưu lại tại đây.'
              : 'Hãy thử chọn "Tất cả ngày", đổi môn học hoặc bấm "Đặt lại bộ lọc".'}
          </p>
          {history.length === 0 && (
            <button
              type="button"
              onClick={onGoToSetup}
              className="inline-flex items-center px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors"
            >
              Tạo học liệu đầu tiên
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const isWorksheet = item.docType === 'Phiếu học tập';
            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isWorksheet
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-sky-50 text-sky-700 border border-sky-200'
                    }`}
                  >
                    {isWorksheet ? (
                      <FileText className="w-5 h-5" />
                    ) : (
                      <ClipboardCheck className="w-5 h-5" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`font-semibold px-2 py-0.5 rounded border ${
                          isWorksheet
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-sky-50 text-sky-800 border-sky-200'
                        }`}
                      >
                        {item.docType}
                      </span>
                      {item.shortCode && (
                        <span className="font-mono font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                          {item.shortCode}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-slate-500 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        {item.createdAt}
                      </span>
                    </div>

                    <h2 className="text-base font-semibold text-slate-900 leading-snug break-words">
                      {item.title}
                    </h2>

                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>Môn học: <strong className="font-medium text-slate-800">{item.subjectName}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{item.durationMinutes} phút</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0 lg:justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenPreview(item)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Xem lại / Xuất Word
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenQrShare(item)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Lấy Link / Mã QR
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Xác nhận xóa bản lưu"
        description={
          pendingDelete
            ? `Bạn có chắc muốn xóa "${pendingDelete.title}" (${pendingDelete.docType}) khỏi lịch sử lưu vết?`
            : ''
        }
        confirmLabel="Xóa bản lưu"
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteRecord(pendingDelete.id);
            onNotify('Đã xóa bản ghi khỏi lịch sử lưu vết.', 'info');
            setPendingDelete(null);
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={confirmClearAll}
        title="Xóa toàn bộ lịch sử lưu vết?"
        description={`Thao tác này sẽ xóa toàn bộ ${history.length} Phiếu học tập và Bài kiểm tra đã lưu trên trình duyệt này. Bạn không thể hoàn tác.`}
        confirmLabel="Xóa toàn bộ"
        onConfirm={() => {
          onClearAll();
          setConfirmClearAll(false);
          setSubjectFilter('all');
          setDateFilter('');
          setTypeFilter('all');
          setSearchQuery('');
          onNotify('Đã xóa toàn bộ lịch sử lưu vết.', 'info');
        }}
        onCancel={() => setConfirmClearAll(false)}
      />
    </div>
  );
}
