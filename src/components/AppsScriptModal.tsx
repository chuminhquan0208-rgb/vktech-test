import { useState } from 'react';
import { Check, Copy, X, Code2 } from 'lucide-react';
import { GOOGLE_APPS_SCRIPT_CODE } from '../utils/appsScriptTemplate.ts';

interface AppsScriptModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export default function AppsScriptModal({ open, onClose, onNotify }: AppsScriptModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      setCopied(true);
      onNotify('Đã sao chép mã Code.gs cho Google Sheets.', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Trình duyệt không cho phép sao chép tự động. Vui lòng chọn mã và sao chép thủ công.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-2.5">
            <Code2 className="w-5 h-5 text-sky-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                Hướng dẫn lấy mã Google Sheets (3 bước)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Tạo file Google Sheets riêng để tự động ghi bài nộp (<code className="font-mono">doPost</code>) và đọc bảng điểm (<code className="font-mono">doGet?action=getResults</code>).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3 concise setup steps */}
        <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs text-slate-700">
          <li className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
            <span className="font-bold text-sky-800">Bước 1 · Mở Script</span>
            <p className="leading-relaxed">
              Tạo file Google Sheets mới → vào <strong>Tiện ích mở rộng</strong> → <strong>Apps Script</strong>.
            </p>
          </li>
          <li className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
            <span className="font-bold text-sky-800">Bước 2 · Dán Code.gs</span>
            <p className="leading-relaxed">
              Xóa code mặc định, dán toàn bộ đoạn mã bên dưới vào file <code className="font-mono">Code.gs</code> rồi nhấn <strong>Lưu</strong>.
            </p>
          </li>
          <li className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
            <span className="font-bold text-sky-800">Bước 3 · Triển khai</span>
            <p className="leading-relaxed">
              Chọn <strong>Triển khai</strong> → <strong>Bản triển khai mới</strong> → <strong>Ứng dụng web</strong> → quyền truy cập <strong>Bất kỳ ai (Anyone)</strong> → sao chép link <code className="font-mono">/exec</code>.
            </p>
          </li>
        </ol>

        <pre className="flex-1 min-h-[200px] overflow-auto p-4 bg-slate-900 text-slate-100 rounded-xl text-xs font-mono leading-relaxed">
          {GOOGLE_APPS_SCRIPT_CODE}
        </pre>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Đã sao chép!' : 'Sao chép mã'}
          </button>
        </div>
      </div>
    </div>
  );
}
