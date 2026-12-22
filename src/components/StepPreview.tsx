import { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import {
  Download,
  QrCode,
  Link2,
  ExternalLink,
  Eye,
  EyeOff,
  Check,
  Copy,
  Edit3,
  X,
  Code2,
  FileDown,
  AlertTriangle,
  Loader2,
  Globe,
  FileCode2,
  CheckCircle2,
  PlugZap,
} from 'lucide-react';
import type {
  DistributionSettings,
  GeneratedMaterial,
  QuizData,
  WorksheetData,
} from '../types.ts';
import { exportQuizDocx, exportWorksheetDocx } from '../utils/docxExporter.ts';
import {
  buildQuizShareUrl,
  downloadQrImagePng,
  isPreviewHost,
  normalizeBaseUrl,
  safeFilename,
} from '../utils/quizCodec.ts';
import { buildShortShareUrl } from '../utils/sharedStore.ts';
import {
  getSavedWebhookUrl,
  isValidAppsScriptExecUrl,
  testWebhookConnection,
} from '../utils/submissionStore.ts';
import { buildGoogleFormScript } from '../utils/appsScriptTemplate.ts';
import AppsScriptModal from './AppsScriptModal.tsx';

interface StepPreviewProps {
  material: GeneratedMaterial | null;
  shortCode: string;
  shareSyncState: 'idle' | 'syncing' | 'local' | 'server' | 'cloud';
  onResyncShare: () => void;
  onUpdateMaterial: (next: GeneratedMaterial) => void;
  onGoToSetup: () => void;
  distribution: DistributionSettings;
  onUpdateDistribution: (patch: Partial<DistributionSettings>) => void;
  onOpenTestQuiz: (url: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
  openQrTrigger?: number;
}

const LETTERS = ['A', 'B', 'C', 'D'];

export default function StepPreview({
  material,
  shortCode,
  shareSyncState,
  onResyncShare,
  onUpdateMaterial,
  onGoToSetup,
  distribution,
  onUpdateDistribution,
  onNotify,
  openQrTrigger = 0,
}: StepPreviewProps) {
  const [showAnswers, setShowAnswers] = useState(true);
  const [isEditingWorksheet, setIsEditingWorksheet] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [scriptModalOpen, setScriptModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string>('');
  const [qrLoading, setQrLoading] = useState<boolean>(false);
  const [qrLinkMode, setQrLinkMode] = useState<'short' | 'embedded'>('short');

  const [showQuickWebhook, setShowQuickWebhook] = useState(false);
  const [showQuickPublicUrl, setShowQuickPublicUrl] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const quiz = material?.kind === 'quiz' ? (material as QuizData) : null;

  const effectiveBaseUrl = useMemo(
    () => normalizeBaseUrl(distribution.publicAppUrl),
    [distribution.publicAppUrl],
  );
  const isPreviewBase = useMemo(() => isPreviewHost(effectiveBaseUrl), [effectiveBaseUrl]);
  const effectiveWebhookUrl = useMemo(
    () => (distribution.webhookUrl || getSavedWebhookUrl() || '').trim(),
    [distribution.webhookUrl],
  );
  const isWebhookValid = useMemo(
    () => isValidAppsScriptExecUrl(effectiveWebhookUrl),
    [effectiveWebhookUrl],
  );

  const shortUrl = useMemo(() => {
    if (!material || !shortCode) return '';
    return buildShortShareUrl(
      material.kind,
      shortCode,
      distribution.publicAppUrl,
      isWebhookValid ? effectiveWebhookUrl : undefined,
    );
  }, [material, shortCode, distribution.publicAppUrl, effectiveWebhookUrl, isWebhookValid]);

  // Compressed URL (#/q?m=1&d=...) strictly embedding webhookUrl (`w`) from config / localStorage
  const embeddedQuizUrl = useMemo(() => {
    if (!quiz) return '';
    return buildQuizShareUrl(
      quiz,
      { ...distribution, webhookUrl: effectiveWebhookUrl },
      'mobile',
    );
  }, [quiz, distribution, effectiveWebhookUrl]);

  const activeQrUrl = quiz && qrLinkMode === 'embedded' ? embeddedQuizUrl : shortUrl;

  // Auto-open QR modal when launched from "Lấy Link / Mã QR" in History archive
  useEffect(() => {
    if (openQrTrigger > 0 && material) {
      setQrModalOpen(true);
    }
  }, [openQrTrigger, material]);

  // Generate crisp PNG QR image (>= 400x400px, white background with border margin)
  useEffect(() => {
    if (!qrModalOpen || !activeQrUrl) return;
    let cancelled = false;
    setQrLoading(true);
    setQrError('');

    QRCode.toDataURL(activeQrUrl, {
      width: 400,
      margin: 3,
      errorCorrectionLevel: qrLinkMode === 'embedded' ? 'L' : 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setQrDataUrl(dataUrl);
          setQrLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('QR generation error:', err);
          setQrDataUrl('');
          setQrError(
            qrLinkMode === 'embedded'
              ? 'Đề kiểm tra quá dài để nén vào 1 mã QR tự chứa. Hãy chuyển sang "Link ngắn" hoặc giảm số câu hỏi.'
              : 'Không thể tạo mã QR cho đường dẫn này. Vui lòng kiểm tra lại URL.',
          );
          setQrLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [qrModalOpen, activeQrUrl, qrLinkMode]);

  if (!material) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Chưa có học liệu nào được tạo</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Hãy tải tài liệu ở bước 01, phân tích cấu trúc bài học và nhấn &ldquo;Tạo học liệu bằng AI&rdquo; để xem trước, chỉnh sửa và phát bài.
        </p>
        <button
          type="button"
          onClick={onGoToSetup}
          className="px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
        >
          Quay lại 01. Tài liệu &amp; Cấu hình
        </button>
      </div>
    );
  }

  const copyText = async (text: string, key: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify(successMessage, 'success');
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      onNotify('Trình duyệt không cho phép sao chép tự động. Vui lòng chọn và sao chép thủ công.', 'error');
    }
  };

  const handleExportDocx = async () => {
    setIsExporting(true);
    try {
      if (material.kind === 'worksheet') {
        await exportWorksheetDocx(material);
      } else {
        await exportQuizDocx(material);
      }
      onNotify('Đã xuất file Word (.docx) thành công.', 'success');
    } catch (err) {
      console.error(err);
      onNotify('Không thể xuất file Word. Vui lòng thử lại.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenQrModal = () => {
    setQrModalOpen(true);
  };

  const handleDownloadQrPng = async () => {
    if (!qrDataUrl || !material) return;
    const baseName = material.kind === 'worksheet' ? material.lessonTitle : material.title;
    try {
      await downloadQrImagePng(qrDataUrl, `QR_${shortCode || safeFilename(baseName)}.png`);
      onNotify('Đã tải ảnh mã QR (.png) sắc nét (400×400px) về máy.', 'success');
    } catch (err) {
      console.error('Download QR PNG error:', err);
      onNotify('Không thể tải ảnh mã QR. Vui lòng thử lại.', 'error');
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setTestFeedback(null);
    try {
      const res = await testWebhookConnection(distribution.webhookUrl);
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

  const syncLabel =
    shareSyncState === 'syncing'
      ? 'Đang lưu đường dẫn chia sẻ...'
      : shareSyncState === 'cloud'
        ? 'Đã đồng bộ Google Sheets & trình duyệt'
        : shareSyncState === 'server'
          ? 'Đã lưu trên máy chủ & trình duyệt (mở được trên mọi thiết bị)'
          : 'Đã lưu trên trình duyệt này';

  const renderStudentLinkBox = () => (
    <section className="bg-white border border-sky-200 rounded-xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Đường link truy cập dành cho Sinh viên
            </h2>
            {isWebhookValid && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                Đã kết nối tự động thu điểm
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Mã ngắn <strong className="font-mono text-slate-800">{shortCode}</strong> · {syncLabel}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => copyText(shortUrl, 'short-link', 'Đã copy đường link dành cho sinh viên!')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
          >
            {copiedKey === 'short-link' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedKey === 'short-link' ? 'Đã copy!' : 'Copy Link'}
          </button>
          <a
            href={shortUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Mở link
          </a>
          <button
            type="button"
            onClick={handleOpenQrModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            Tạo / Lưu mã QR
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
        <Link2 className="w-4 h-4 text-sky-700 shrink-0" />
        <input
          type="text"
          readOnly
          value={shortUrl}
          onFocus={(e) => e.currentTarget.select()}
          aria-label="Đường link truy cập dành cho Sinh viên"
          className="w-full bg-transparent text-xs sm:text-sm font-mono text-slate-800 focus:outline-none"
        />
      </div>

      {/* Compact Webhook bar when missing OR quick editor */}
      {!isWebhookValid && (
        <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              Chưa gắn Google Sheets Webhook để tự động thu điểm
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setScriptModalOpen(true)}
                className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
              >
                Lấy mã Google Sheets
              </button>
              <button
                type="button"
                onClick={() => setShowQuickWebhook((v) => !v)}
                className="px-2.5 py-1 text-xs font-semibold text-amber-950 bg-amber-200/80 hover:bg-amber-200 rounded-md transition-colors whitespace-nowrap"
              >
                {showQuickWebhook ? 'Thu gọn' : 'Dán Webhook ngay'}
              </button>
            </div>
          </div>

          {showQuickWebhook && (
            <div className="space-y-1.5 pt-1 border-t border-amber-200/70">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={distribution.webhookUrl}
                  onChange={(e) => {
                    setTestFeedback(null);
                    onUpdateDistribution({ webhookUrl: e.target.value });
                  }}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  autoFocus
                  className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
                <button
                  type="button"
                  onClick={() => void handleTestWebhook()}
                  disabled={testingWebhook}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {testingWebhook ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PlugZap className="w-3.5 h-3.5" />
                  )}
                  Kiểm tra kết nối
                </button>
              </div>
              {testFeedback && (
                <p
                  className={`text-[11px] font-medium ${
                    testFeedback.ok ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {testFeedback.message}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Preview host notice with inline quick Public App URL input */}
      {isPreviewBase && (
        <div className="space-y-2 text-[11px] text-orange-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Đang dùng link Preview nội bộ (điện thoại có thể gặp lỗi Cookie check).
            </span>
            <button
              type="button"
              onClick={() => setShowQuickPublicUrl((v) => !v)}
              className="text-xs font-semibold text-orange-900 underline hover:text-orange-950 whitespace-nowrap"
            >
              {showQuickPublicUrl ? 'Đóng ô nhập' : 'Nhập tên miền công khai'}
            </button>
          </div>
          {showQuickPublicUrl && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={distribution.publicAppUrl}
                onChange={(e) => onUpdateDistribution({ publicAppUrl: e.target.value })}
                placeholder="https://vktech-quizlab.vercel.app"
                autoFocus
                className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-orange-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600 text-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  setShowQuickPublicUrl(false);
                  onNotify('Đã lưu tên miền công khai và cập nhật link/QR.', 'success');
                }}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-orange-700 hover:bg-orange-800 rounded-lg whitespace-nowrap shrink-0"
              >
                Lưu URL
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );

  const renderSharedModals = () => {
    const titleText = material.kind === 'worksheet' ? material.lessonTitle : material.title;
    return (
      <>
        {qrModalOpen && (
          <div
            className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setQrModalOpen(false)}
          >
            <div
              className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 space-y-5 shadow-xl max-h-[94vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {material.kind === 'worksheet'
                      ? 'Mã QR Phiếu học tập'
                      : 'Phát bài qua Mã QR'}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {titleText} · Mã ngắn <span className="font-mono font-semibold">{shortCode}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(false)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
                  aria-label="Đóng modal mã QR"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Public App URL */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="public-app-url-input"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700"
                  >
                    <Globe className="w-3.5 h-3.5 text-slate-500" />
                    Tên miền / URL công khai (Public App URL)
                  </label>
                  {distribution.publicAppUrl.trim() && (
                    <button
                      type="button"
                      onClick={() => onUpdateDistribution({ publicAppUrl: '' })}
                      className="text-xs text-slate-500 hover:text-slate-800 hover:underline whitespace-nowrap"
                    >
                      Dùng URL hiện tại
                    </button>
                  )}
                </div>
                <input
                  id="public-app-url-input"
                  type="url"
                  value={distribution.publicAppUrl}
                  onChange={(e) => onUpdateDistribution({ publicAppUrl: e.target.value })}
                  placeholder="https://vktech-quizlab.vercel.app"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600 focus:bg-white"
                />
                <p className="text-[11px] text-slate-500">
                  Tự lưu trên trình duyệt (chỉ cần nhập 1 lần). Hệ thống tự bỏ dấu <code className="font-mono">/</code> cuối; để trống sẽ dùng đường dẫn hiện tại.
                </p>
              </div>

              {isPreviewBase && (
                <div className="flex items-start gap-2.5 px-3.5 py-2.5 bg-orange-50 border border-orange-300 rounded-lg text-xs text-orange-950 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                  <span>
                    Lưu ý: Bạn đang tạo QR từ link Preview nội bộ nên điện thoại có thể báo lỗi Cookie check. Hãy nhập URL công khai sau khi deploy (Vercel/Netlify) hoặc dùng link Google Form.
                  </span>
                </div>
              )}

              {/* Mode selector for Quiz: Short link vs Embedded compressed link (#/q?m=1&d=...) with webhookUrl */}
              {quiz && (
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setQrLinkMode('short')}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                      qrLinkMode === 'short'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Link ngắn ({shortCode})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQrLinkMode('embedded')}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                      qrLinkMode === 'embedded'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Link tự chứa đề + Webhook
                  </button>
                </div>
              )}

              {/* Sparse crisp QR PNG */}
              <div className="flex flex-col items-center justify-center p-5 bg-white border border-slate-200 rounded-xl space-y-3">
                {qrLoading ? (
                  <div className="w-[288px] h-[288px] flex flex-col items-center justify-center gap-2 text-slate-500 bg-slate-50 rounded-lg">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span className="text-xs">Đang tạo ảnh mã QR sắc nét...</span>
                  </div>
                ) : qrError ? (
                  <div className="w-full min-h-[200px] flex flex-col items-center justify-center gap-2 text-center p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                    <AlertTriangle className="w-6 h-6 shrink-0" />
                    <p>{qrError}</p>
                  </div>
                ) : qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`Mã QR: ${titleText}`}
                    width={300}
                    height={300}
                    className="w-[280px] h-[280px] sm:w-[300px] sm:h-[300px] object-contain bg-white rounded-md border border-slate-200 p-1"
                  />
                ) : null}

                <div className="flex flex-col items-center gap-1 text-center w-full">
                  <p className="text-xs font-mono text-slate-800 break-all max-h-16 overflow-y-auto px-2">
                    {activeQrUrl}
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {qrLinkMode === 'embedded' && quiz
                      ? `Đã nhúng đề${effectiveWebhookUrl ? ' + Webhook thu điểm' : ' (chưa gắn Webhook)'} · ${activeQrUrl.length} ký tự`
                      : `Quét bằng camera điện thoại · Chỉ ${activeQrUrl.length} ký tự (QR siêu thưa, cực dễ quét)`}
                  </p>
                </div>
              </div>

              {/* Webhook input to sync short-code data & collect scores */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700">
                    URL Google Apps Script Webhook (đồng bộ đề &amp; thu điểm)
                  </label>
                  <div className="flex items-center gap-3">
                    {distribution.webhookUrl.trim() && (
                      <button
                        type="button"
                        onClick={onResyncShare}
                        className="text-xs font-medium text-emerald-700 hover:underline whitespace-nowrap"
                      >
                        Đồng bộ lại
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setScriptModalOpen(true)}
                      className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
                    >
                      Lấy mã Google Sheets
                    </button>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={distribution.webhookUrl}
                    onChange={(e) => {
                      setTestFeedback(null);
                      onUpdateDistribution({ webhookUrl: e.target.value });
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
                </div>
                {testFeedback ? (
                  <p
                    className={`text-[11px] font-medium ${
                      testFeedback.ok ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {testFeedback.message}
                  </p>
                ) : isWebhookValid ? (
                  <p className="text-[11px] font-medium text-emerald-700">
                    Đã gắn Webhook tự động thu điểm vào mã QR
                  </p>
                ) : (
                  <p className="text-[11px] font-medium text-red-700">
                    Chưa gắn Webhook (/exec) — bài nộp từ điện thoại sẽ KHÔNG tự về bảng điểm GV
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  disabled={!qrDataUrl || qrLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileDown className="w-4 h-4" />
                  Tải ảnh mã QR (.png)
                </button>
                <button
                  type="button"
                  onClick={() => copyText(activeQrUrl, 'modal-short', 'Đã copy đường link!')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedKey === 'modal-short' ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Copy className="w-4 h-4 text-slate-600" />
                  )}
                  {copiedKey === 'modal-short' ? 'Đã copy!' : 'Copy Link'}
                </button>
                <a
                  href={activeQrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="w-4 h-4" />
                  Mở link
                </a>
              </div>

              {quiz && (
                <div
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    isPreviewBase
                      ? 'bg-emerald-50/80 border-emerald-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-slate-900">
                        Phương án không cần deploy (dùng Google Form)
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Dán mã vào <span className="font-mono">script.google.com</span> rồi nhấn Chạy để nhận link Google Form ngắn gọn.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          buildGoogleFormScript(quiz, distribution.durationMinutes),
                          'modal-gform',
                          'Đã sao chép mã tạo Google Form. Mở script.google.com, dán mã và nhấn Chạy.',
                        )
                      }
                      className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        isPreviewBase
                          ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                          : 'bg-white hover:bg-slate-100 text-slate-800 border border-slate-300'
                      }`}
                    >
                      {copiedKey === 'modal-gform' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5" />
                      )}
                      Sao chép mã tạo Google Form
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <AppsScriptModal
          open={scriptModalOpen}
          onClose={() => setScriptModalOpen(false)}
          onNotify={onNotify}
        />
      </>
    );
  };

  // === PHIẾU HỌC TẬP ===
  if (material.kind === 'worksheet') {
    const ws = material as WorksheetData;
    const updateWs = (patch: Partial<WorksheetData>) => {
      onUpdateMaterial({ ...ws, ...patch });
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              02. Xem trước Phiếu học tập
            </h1>
            <p className="text-sm text-slate-600">
              {ws.subjectName} · {ws.durationMinutes} phút
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIsEditingWorksheet((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
                isEditingWorksheet
                  ? 'border-sky-600 bg-sky-50 text-sky-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Edit3 className="w-4 h-4" />
              {isEditingWorksheet ? 'Hoàn tất chỉnh sửa' : 'Chỉnh sửa trực tiếp'}
            </button>
            <button
              type="button"
              onClick={handleExportDocx}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              {isExporting ? 'Đang xuất...' : 'Xuất file Word (.docx)'}
            </button>
          </div>
        </div>

        {/* Khung Đường link truy cập ngắn dành cho Sinh viên (Phiếu học tập) */}
        {renderStudentLinkBox()}

        <article className="bg-white border border-slate-200 rounded-xl p-6 md:p-10 max-w-4xl mx-auto space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-center pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                {ws.schoolName}
              </p>
            </div>
            <div>
              <p className="text-base font-bold uppercase text-slate-900">PHIẾU HỌC TẬP</p>
              <p className="text-xs italic text-slate-600 mt-0.5">
                Thời gian thực hiện: {ws.durationMinutes} phút
              </p>
            </div>
          </div>

          <div className="space-y-1 text-sm text-slate-800">
            <p>
              <span className="font-semibold">Môn học / Mô-đun:</span> {ws.subjectName}
            </p>
            <p>
              <span className="font-semibold">Bài học:</span> {ws.lessonTitle}
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-600 pt-1">
              <span>Lớp: {ws.className}</span>
              <span>Giảng viên: {ws.teacherName}</span>
              <span>{ws.dateText}</span>
            </div>
          </div>

          <section className="space-y-2">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              I. Mục tiêu học tập
            </h2>
            {isEditingWorksheet ? (
              <textarea
                rows={4}
                value={ws.objectives.join('\n')}
                onChange={(e) =>
                  updateWs({
                    objectives: e.target.value.split('\n').filter((l) => l.trim().length > 0),
                  })
                }
                className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            ) : (
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-800 leading-relaxed">
                {ws.objectives.map((obj, idx) => (
                  <li key={idx}>{obj}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              II. Chuẩn bị &amp; Hướng dẫn
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-900">1. Dụng cụ, thiết bị, tài liệu</p>
                {isEditingWorksheet ? (
                  <textarea
                    rows={4}
                    value={ws.preparation.materials.join('\n')}
                    onChange={(e) =>
                      updateWs({
                        preparation: {
                          ...ws.preparation,
                          materials: e.target.value.split('\n').filter((l) => l.trim()),
                        },
                      })
                    }
                    className="w-full p-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                ) : (
                  <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
                    {ws.preparation.materials.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-slate-900">2. Hướng dẫn &amp; An toàn lao động</p>
                {isEditingWorksheet ? (
                  <textarea
                    rows={4}
                    value={ws.preparation.guide.join('\n')}
                    onChange={(e) =>
                      updateWs({
                        preparation: {
                          ...ws.preparation,
                          guide: e.target.value.split('\n').filter((l) => l.trim()),
                        },
                      })
                    }
                    className="w-full p-2.5 text-sm border border-slate-300 rounded-lg"
                  />
                ) : (
                  <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
                    {ws.preparation.guide.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              III. Nhiệm vụ học tập
            </h2>
            <div className="space-y-3">
              {ws.tasks.map((task, idx) => (
                <div key={idx} className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    {isEditingWorksheet ? (
                      <input
                        type="text"
                        value={task.title}
                        onChange={(e) => {
                          const next = [...ws.tasks];
                          next[idx] = { ...task, title: e.target.value };
                          updateWs({ tasks: next });
                        }}
                        className="flex-1 px-2 py-1 text-sm font-semibold bg-white border border-slate-300 rounded"
                      />
                    ) : (
                      <h3 className="text-sm font-semibold text-slate-900">
                        {idx + 1}. {task.title}
                      </h3>
                    )}
                    <span className="text-xs font-medium text-sky-800 whitespace-nowrap shrink-0">
                      {task.stage}
                    </span>
                  </div>
                  <div className="p-4 space-y-2.5 text-sm text-slate-800">
                    {isEditingWorksheet ? (
                      <>
                        <textarea
                          rows={2}
                          value={task.instructions}
                          onChange={(e) => {
                            const next = [...ws.tasks];
                            next[idx] = { ...task, instructions: e.target.value };
                            updateWs({ tasks: next });
                          }}
                          className="w-full p-2 text-sm border border-slate-300 rounded"
                        />
                        <textarea
                          rows={3}
                          value={task.questions.join('\n')}
                          onChange={(e) => {
                            const next = [...ws.tasks];
                            next[idx] = {
                              ...task,
                              questions: e.target.value.split('\n').filter((l) => l.trim()),
                            };
                            updateWs({ tasks: next });
                          }}
                          className="w-full p-2 text-sm border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          value={task.expectedOutput}
                          onChange={(e) => {
                            const next = [...ws.tasks];
                            next[idx] = { ...task, expectedOutput: e.target.value };
                            updateWs({ tasks: next });
                          }}
                          className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded"
                        />
                      </>
                    ) : (
                      <>
                        <p className="italic text-slate-600">{task.instructions}</p>
                        <ol className="list-decimal pl-5 space-y-1">
                          {task.questions.map((qText, qi) => (
                            <li key={qi}>{qText}</li>
                          ))}
                        </ol>
                        <p className="pt-1 text-xs text-slate-600">
                          <span className="font-semibold text-slate-800">Sản phẩm cần đạt:</span>{' '}
                          {task.expectedOutput}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              IV. Không gian trình bày kết quả
            </h2>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 italic">
              {ws.presentationPrompts.map((pr, i) => (
                <li key={i}>{pr}</li>
              ))}
            </ul>
            <div className="border border-slate-200 rounded-lg p-4 space-y-5 bg-slate-50/40">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="border-b border-dashed border-slate-300 h-2" />
              ))}
            </div>
          </section>

          <section className="space-y-2 pt-2 border-t border-slate-200">
            <h2 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
              V. Nhận xét của Giảng viên
            </h2>
            {isEditingWorksheet ? (
              <textarea
                rows={2}
                value={ws.teacherFeedbackGuide}
                onChange={(e) => updateWs({ teacherFeedbackGuide: e.target.value })}
                className="w-full p-2.5 text-sm border border-slate-300 rounded-lg"
              />
            ) : (
              <p className="text-sm text-slate-700">
                <span className="font-semibold">Tiêu chí đánh giá:</span> {ws.teacherFeedbackGuide}
              </p>
            )}
          </section>
        </article>
        {renderSharedModals()}
      </div>
    );
  }

  // === BÀI KIỂM TRA ===
  const activeQuiz = material as QuizData;
  const mcqTotalPoints = Number(((10 * activeQuiz.mcqWeight) / 100).toFixed(2));
  const perMcqPt =
    activeQuiz.mcqs.length > 0 ? Number((mcqTotalPoints / activeQuiz.mcqs.length).toFixed(2)) : 0;
  const exTotalPoints = Number(((10 * activeQuiz.exerciseWeight) / 100).toFixed(2));
  const hasMcqs = activeQuiz.mcqs.length > 0;

  return (
    <div className="space-y-6">
      {/* Header + Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            02. Xem trước &amp; Phát bài kiểm tra
          </h1>
          <p className="text-sm text-slate-600 tabular-nums">
            {activeQuiz.subjectName} · {activeQuiz.durationMinutes} phút · Thang điểm 10
            {hasMcqs ? ` · ${activeQuiz.mcqs.length} câu trắc nghiệm` : ''}
            {activeQuiz.exercises.length > 0 ? ` · ${activeQuiz.exercises.length} bài tập` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setShowAnswers((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showAnswers
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {showAnswers ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            {showAnswers ? 'Đang hiện đáp án' : 'Hiện Đáp án & Chấm'}
          </button>

          <button
            type="button"
            onClick={handleExportDocx}
            disabled={isExporting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            {isExporting ? 'Đang xuất...' : 'Xuất file Word (.docx)'}
          </button>
        </div>
      </div>

      {/* Khung Đường link truy cập ngắn dành cho Sinh viên (Bài kiểm tra) */}
      {renderStudentLinkBox()}

      {/* Tùy chọn phát bài */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Thời gian làm bài (phút)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={distribution.durationMinutes}
              onChange={(e) =>
                onUpdateDistribution({
                  durationMinutes: Math.max(1, Number(e.target.value) || activeQuiz.durationMinutes),
                })
              }
              className="w-full px-3 py-2 text-sm tabular-nums bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <div className="lg:col-span-9 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                URL Google Apps Script Webhook (tự lưu đề lên Sheets &amp; gom điểm lớp)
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
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={distribution.webhookUrl}
                onChange={(e) => {
                  setTestFeedback(null);
                  onUpdateDistribution({ webhookUrl: e.target.value });
                }}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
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
            </div>
            {testFeedback && (
              <p
                className={`text-[11px] font-medium ${
                  testFeedback.ok ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {testFeedback.message}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Nội dung Đề kiểm tra */}
      <article className="bg-white border border-slate-200 rounded-xl p-6 md:p-8 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-center pb-5 border-b border-slate-200">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              {activeQuiz.schoolName}
            </p>
          </div>
          <div>
            <p className="text-base font-bold uppercase text-slate-900">{activeQuiz.title}</p>
            <p className="text-xs italic text-slate-600 mt-0.5">
              Thời gian làm bài: {activeQuiz.durationMinutes} phút
            </p>
          </div>
        </div>

        <div className="space-y-1 text-sm text-slate-700 border-b border-slate-100 pb-4">
          <p>
            <span className="font-semibold text-slate-900">Phạm vi:</span> {activeQuiz.lessonTitle} · Thời gian: {activeQuiz.durationMinutes} phút · Thang điểm 10
          </p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-600">
            <span>Lớp: {activeQuiz.className || '................'}</span>
            <span>Giảng viên: {activeQuiz.teacherName || '................'}</span>
          </div>
        </div>

        {activeQuiz.mcqs.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
                Phần {activeQuiz.exercises.length > 0 ? 'I' : ''}. Trắc nghiệm ({mcqTotalPoints} điểm)
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {activeQuiz.mcqs.length} câu · ~{perMcqPt} điểm/câu
              </span>
            </div>

            <div className="space-y-4">
              {activeQuiz.mcqs.map((q, idx) => (
                <div
                  key={q.id}
                  className="p-4 border border-slate-200 rounded-lg space-y-3 bg-white"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-slate-900 leading-relaxed">
                      <span className="font-bold tabular-nums">Câu {idx + 1}.</span> {q.question}
                    </p>
                    <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                      {q.bloomTag}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, oi) => {
                      const isCorrect = showAnswers && oi === q.correctIndex;
                      return (
                        <div
                          key={oi}
                          className={`px-3 py-2 rounded-lg border text-sm flex items-start gap-2 ${
                            isCorrect
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-900 font-medium'
                              : 'border-slate-200 bg-slate-50/50 text-slate-700'
                          }`}
                        >
                          <span className="font-semibold shrink-0">{LETTERS[oi]}.</span>
                          <span>{opt}</span>
                        </div>
                      );
                    })}
                  </div>

                  {showAnswers && (
                    <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 leading-relaxed">
                      <span className="font-semibold text-emerald-700">
                        Đáp án đúng: {LETTERS[q.correctIndex]}.
                      </span>{' '}
                      {q.explanation}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {activeQuiz.exercises.length > 0 && (
          <section className="space-y-4 pt-2">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-sky-800 uppercase tracking-wide">
                Phần {activeQuiz.mcqs.length > 0 ? 'II' : ''}. Bài tập tình huống / Thực hành (
                {exTotalPoints} điểm)
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {activeQuiz.exercises.length} bài
              </span>
            </div>

            <div className="space-y-4">
              {activeQuiz.exercises.map((ex, idx) => (
                <div key={ex.id} className="p-4 border border-slate-200 rounded-lg space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Bài {idx + 1} ({ex.points} điểm): {ex.title}
                    </h4>
                    <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                      {ex.bloomTag}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed">{ex.prompt}</p>

                  {showAnswers && (
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">Biểu điểm chấm (Rubric)</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {ex.rubric.map((r, ri) => (
                          <li key={ri}>{r}</li>
                        ))}
                      </ul>
                      <p className="pt-1 text-slate-800">
                        <span className="font-semibold text-emerald-700">Hướng dẫn giải:</span>{' '}
                        {ex.sampleAnswer}
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </article>

      {renderSharedModals()}
    </div>
  );
}
