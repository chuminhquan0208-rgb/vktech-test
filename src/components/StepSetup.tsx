import { useState, useRef } from 'react';
import {
  FileText,
  Upload,
  Plus,
  Trash2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ClipboardList,
  BookOpen,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import {
  BLOOM_LABELS,
  type BloomLevel,
  type GenerationConfig,
  type ParsedCurriculum,
  type QuizFormat,
} from '../types.ts';
import { formatFileSize } from '../utils/quizCodec.ts';

interface StepSetupProps {
  planFile: File | null;
  syllabusFiles: File[];
  onPlanFileChange: (file: File | null) => void;
  onAddSyllabusFiles: (files: File[]) => void;
  onRemoveSyllabusFile: (index: number) => void;
  onAnalyze: () => Promise<void>;
  isAnalyzing: boolean;
  analyzeError: string;
  curriculum: ParsedCurriculum | null;
  config: GenerationConfig;
  onConfigChange: (patch: Partial<GenerationConfig>) => void;
  onGenerate: () => Promise<void>;
  isGenerating: boolean;
  generateStatus: string;
  generateError: string;
}

const ACCEPTED_DOCS = '.docx,.xlsx,.xls,.pdf,.csv,.txt';
const MCQ_PRESETS = [10, 15, 20, 30];

export default function StepSetup({
  planFile,
  syllabusFiles,
  onPlanFileChange,
  onAddSyllabusFiles,
  onRemoveSyllabusFile,
  onAnalyze,
  isAnalyzing,
  analyzeError,
  curriculum,
  config,
  onConfigChange,
  onGenerate,
  isGenerating,
  generateStatus,
  generateError,
}: StepSetupProps) {
  const planInputRef = useRef<HTMLInputElement>(null);
  const syllabusInputRef = useRef<HTMLInputElement>(null);
  const [expandedLessonIds, setExpandedLessonIds] = useState<Record<string, boolean>>({});
  const [showAdminMeta, setShowAdminMeta] = useState(true);

  const toggleLesson = (id: string) => {
    setExpandedLessonIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectedChapter =
    curriculum?.chapters.find((c) => c.id === config.selectedChapterId) ||
    curriculum?.chapters[0] ||
    null;

  const totalFiles = (planFile ? 1 : 0) + syllabusFiles.length;
  const hasCustomTopic = Boolean(config.customLesson.trim() || config.customSubject.trim());
  const canGenerate = Boolean(
    !isGenerating && (curriculum || totalFiles > 0 || hasCustomTopic),
  );

  const sourceHint = curriculum
    ? `Nguồn tham chiếu: Đề cương đã phân tích (${curriculum.subjectName}).`
    : totalFiles > 0
      ? `Nguồn tham chiếu: ${totalFiles} tệp tài liệu vừa tải lên (gửi trực tiếp khi tạo).`
      : hasCustomTopic
        ? `Nguồn tham chiếu: Chủ đề nhập trực tiếp.`
        : `Hãy tải ít nhất 1 tài liệu hoặc nhập tên bài học để bắt đầu tạo.`;

  const handlePlanSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onPlanFileChange(file);
    }
    e.target.value = '';
  };

  const handleSyllabusSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onAddSyllabusFiles(files);
    }
    e.target.value = '';
  };

  const handleRatioPreset = (mcqWeight: number) => {
    onConfigChange({ mcqWeight, exerciseWeight: 100 - mcqWeight });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          01. Tài liệu &amp; Cấu hình học liệu
        </h1>
        <p className="text-sm text-slate-600">
          Tải kế hoạch giảng dạy và đề cương/giáo trình để trích xuất đúng cấu trúc bài học, sau đó chọn thông số tạo phiếu học tập hoặc bài kiểm tra.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Cột trái: Tải tài liệu & Kết quả phân tích */}
        <section className="lg:col-span-6 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Tải tài liệu nguồn</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {totalFiles} tệp đã chọn
              </span>
            </div>

            {/* 1. Kế hoạch giảng dạy */}
            <div className="space-y-2">
              <label className="block text-sm font-medium text-slate-800">
                1. Kế hoạch giảng dạy
              </label>
              <input
                ref={planInputRef}
                type="file"
                accept={ACCEPTED_DOCS}
                onChange={handlePlanSelect}
                className="hidden"
              />
              {planFile ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-sky-50/70 border border-sky-200 rounded-lg">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-sky-700 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{planFile.name}</p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {formatFileSize(planFile.size)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => planInputRef.current?.click()}
                      className="px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 rounded-md transition-colors whitespace-nowrap"
                    >
                      Đổi tệp
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlanFileChange(null)}
                      aria-label="Xóa kế hoạch giảng dạy"
                      className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => planInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-1.5 px-4 py-5 border border-dashed border-slate-300 hover:border-sky-500 hover:bg-sky-50/40 rounded-lg transition-colors cursor-pointer"
                >
                  <Upload className="w-5 h-5 text-slate-500" />
                  <span className="text-sm font-medium text-slate-700">
                    Chọn file Kế hoạch giảng dạy
                  </span>
                  <span className="text-xs text-slate-500">Hỗ trợ .docx · .xlsx · .pdf</span>
                </button>
              )}
            </div>

            {/* 2. Đề cương / Giáo trình (đa file) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-sm font-medium text-slate-800">
                  2. Đề cương / Giáo trình
                </label>
                <span className="text-xs text-slate-500 tabular-nums">
                  {syllabusFiles.length} tệp
                </span>
              </div>
              <input
                ref={syllabusInputRef}
                type="file"
                accept={ACCEPTED_DOCS}
                multiple
                onChange={handleSyllabusSelect}
                className="hidden"
              />

              {syllabusFiles.length > 0 && (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                  {syllabusFiles.map((file, idx) => (
                    <li
                      key={`${file.name}-${file.size}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {formatFileSize(file.size)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveSyllabusFile(idx)}
                        aria-label={`Xóa ${file.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <button
                type="button"
                onClick={() => syllabusInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tải thêm đề cương/giáo trình
              </button>
            </div>

            {analyzeError && (
              <div className="flex items-start gap-2.5 px-3.5 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{analyzeError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onAnalyze}
              disabled={totalFiles === 0 || isAnalyzing}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang phân tích cấu trúc tài liệu...
                </>
              ) : (
                <>Phân tích tài liệu</>
              )}
            </button>
          </div>

          {/* Kết quả trích xuất Chương / Bài học */}
          {curriculum && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Đã trích xuất đúng thứ tự gốc</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1 truncate">
                    {curriculum.subjectName}
                  </h3>
                </div>
                <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0 pt-1">
                  {curriculum.chapters.length} chương ·{' '}
                  {curriculum.chapters.reduce((sum, c) => sum + c.lessons.length, 0)} bài
                </span>
              </div>

              <div className="space-y-4 max-h-[460px] overflow-y-auto pr-1">
                {curriculum.chapters.map((chapter) => (
                  <div key={chapter.id} className="space-y-2">
                    <h4 className="text-sm font-semibold text-slate-800">{chapter.title}</h4>
                    <div className="space-y-1.5 pl-2 border-l border-slate-200">
                      {chapter.lessons.map((lesson) => {
                        const isOpen = Boolean(expandedLessonIds[lesson.id]);
                        const isSelected =
                          config.scopeType === 'lesson' && config.selectedLessonId === lesson.id;
                        return (
                          <div
                            key={lesson.id}
                            className={`rounded-lg border transition-colors ${
                              isSelected
                                ? 'border-sky-300 bg-sky-50/60'
                                : 'border-slate-200 bg-slate-50/40'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleLesson(lesson.id)}
                              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left"
                            >
                              <span className="text-sm font-medium text-slate-900">
                                {lesson.title}
                              </span>
                              {isOpen ? (
                                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                            </button>
                            {isOpen && (
                              <div className="px-3 pb-3 pt-1 border-t border-slate-200/70 space-y-2.5 text-xs text-slate-700">
                                <div>
                                  <p className="font-semibold text-slate-800 mb-1">Mục tiêu</p>
                                  {lesson.objectives.length > 0 ? (
                                    <ul className="list-disc pl-4 space-y-0.5">
                                      {lesson.objectives.map((obj, oi) => (
                                        <li key={oi}>{obj}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="italic text-slate-500">Chưa ghi rõ trong tài liệu.</p>
                                  )}
                                </div>
                                <div>
                                  <p className="font-semibold text-slate-800 mb-1">
                                    Danh sách đề mục kiến thức
                                  </p>
                                  {lesson.topics.length > 0 ? (
                                    <ul className="list-disc pl-4 space-y-0.5">
                                      {lesson.topics.map((topic, ti) => (
                                        <li key={ti}>{topic}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="italic text-slate-500">Chưa ghi rõ trong tài liệu.</p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Cột phải: Cấu hình tạo học liệu */}
        <section className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">Cấu hình tạo học liệu</h2>
              <span className="text-xs text-slate-500">Thang điểm 10</span>
            </div>

            {/* 1. Phạm vi */}
            <div className="space-y-3">
              <label className="block text-sm font-medium text-slate-800">
                1. Chọn phạm vi biên soạn
              </label>
              <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => onConfigChange({ scopeType: 'lesson' })}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    config.scopeType === 'lesson'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Theo Bài học cụ thể
                </button>
                <button
                  type="button"
                  onClick={() => onConfigChange({ scopeType: 'chapter' })}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    config.scopeType === 'chapter'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Theo Chương
                </button>
              </div>

              {curriculum ? (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Chương</label>
                    <select
                      value={selectedChapter?.id || ''}
                      onChange={(e) => {
                        const ch = curriculum.chapters.find((c) => c.id === e.target.value);
                        onConfigChange({
                          selectedChapterId: e.target.value,
                          selectedLessonId: ch?.lessons[0]?.id || '',
                        });
                      }}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                    >
                      {curriculum.chapters.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          {ch.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  {config.scopeType === 'lesson' && selectedChapter && (
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">Bài học</label>
                      <select
                        value={config.selectedLessonId}
                        onChange={(e) => onConfigChange({ selectedLessonId: e.target.value })}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      >
                        {selectedChapter.lessons.map((ls) => (
                          <option key={ls.id} value={ls.id}>
                            {ls.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-xs text-slate-600">
                    Bạn có thể phân tích tài liệu bên trái, <strong>hoặc</strong> tạo ngay từ tệp đã tải lên / nhập tên bài học trực tiếp dưới đây:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">
                        Tên môn học / Mô-đun
                      </label>
                      <input
                        type="text"
                        value={config.customSubject}
                        onChange={(e) => onConfigChange({ customSubject: e.target.value })}
                        placeholder="VD: Kỹ thuật điện cơ bản"
                        className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">
                        Tên bài học / Chủ đề
                      </label>
                      <input
                        type="text"
                        value={config.customLesson}
                        onChange={(e) => onConfigChange({ customLesson: e.target.value })}
                        placeholder="VD: Bài 1: An toàn điện"
                        className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 2. Loại tài liệu (2 Radio Card lớn) */}
            <div className="space-y-2.5">
              <label className="block text-sm font-medium text-slate-800">
                2. Loại tài liệu cần tạo
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onConfigChange({ materialType: 'worksheet', durationMinutes: 45 })}
                  className={`flex flex-col items-start gap-2 p-4 rounded-xl border text-left transition-all ${
                    config.materialType === 'worksheet'
                      ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <BookOpen
                      className={`w-5 h-5 ${
                        config.materialType === 'worksheet' ? 'text-sky-700' : 'text-slate-500'
                      }`}
                    />
                    <span
                      className={`w-4 h-4 rounded-full border-2 ${
                        config.materialType === 'worksheet'
                          ? 'border-sky-600 bg-sky-600 shadow-[inset_0_0_0_3px_#fff]'
                          : 'border-slate-300'
                      }`}
                    />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Phiếu học tập</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Chuẩn sư phạm nghề: Khám phá, Vận dụng và Tự đánh giá.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onConfigChange({ materialType: 'quiz', durationMinutes: 15 })}
                  className={`flex flex-col items-start gap-2 p-4 rounded-xl border text-left transition-all ${
                    config.materialType === 'quiz'
                      ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <ClipboardList
                      className={`w-5 h-5 ${
                        config.materialType === 'quiz' ? 'text-sky-700' : 'text-slate-500'
                      }`}
                    />
                    <span
                      className={`w-4 h-4 rounded-full border-2 ${
                        config.materialType === 'quiz'
                          ? 'border-sky-600 bg-sky-600 shadow-[inset_0_0_0_3px_#fff]'
                          : 'border-slate-300'
                      }`}
                    />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Bài kiểm tra</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Thang 10, kèm đáp án, xuất Word và phát QR trực tuyến.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {/* 3. Thông số chung */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  Thời gian (phút)
                </label>
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={config.durationMinutes}
                  onChange={(e) =>
                    onConfigChange({ durationMinutes: Math.max(1, Number(e.target.value) || 15) })
                  }
                  className="w-full px-3 py-2 text-sm tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  Mức độ nhận thức (Bloom)
                </label>
                <select
                  value={config.bloomLevel}
                  onChange={(e) => onConfigChange({ bloomLevel: e.target.value as BloomLevel })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                >
                  {(Object.keys(BLOOM_LABELS) as BloomLevel[]).map((key) => (
                    <option key={key} value={key}>
                      {BLOOM_LABELS[key].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-xs text-slate-500 -mt-2">{BLOOM_LABELS[config.bloomLevel].desc}</p>

            {/* 4. Nếu là Bài kiểm tra: Chọn dạng bài kiểm tra (đúng 3 lựa chọn) */}
            {config.materialType === 'quiz' && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <label className="block text-sm font-medium text-slate-800">
                  3. Chọn dạng bài kiểm tra
                </label>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'mcq', label: 'Trắc nghiệm' },
                      { key: 'mixed', label: 'Trắc nghiệm + Bài tập' },
                      { key: 'exercise', label: 'Bài tập' },
                    ] as Array<{ key: QuizFormat; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => onConfigChange({ quizFormat: opt.key })}
                      className={`px-3 py-2.5 text-xs font-semibold rounded-lg border transition-colors text-center ${
                        config.quizFormat === opt.key
                          ? 'border-sky-600 bg-sky-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {config.quizFormat === 'mcq' && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-700">
                        Số lượng câu trắc nghiệm
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={config.mcqCount}
                        onChange={(e) =>
                          onConfigChange({
                            mcqCount: Math.max(1, Math.min(50, Number(e.target.value) || 10)),
                          })
                        }
                        className="w-20 px-2.5 py-1 text-sm tabular-nums text-center bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {MCQ_PRESETS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => onConfigChange({ mcqCount: n })}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border tabular-nums transition-colors ${
                            config.mcqCount === n
                              ? 'border-sky-600 bg-sky-50 text-sky-700'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {n} câu
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {config.quizFormat === 'mixed' && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">Số câu trắc nghiệm</label>
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={config.mcqCount}
                          onChange={(e) =>
                            onConfigChange({
                              mcqCount: Math.max(1, Math.min(40, Number(e.target.value) || 10)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm tabular-nums bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">Số bài tập</label>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={config.exerciseCount}
                          onChange={(e) =>
                            onConfigChange({
                              exerciseCount: Math.max(1, Math.min(8, Number(e.target.value) || 2)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm tabular-nums bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-slate-700">
                        <span>Tỷ lệ điểm (Trắc nghiệm / Bài tập)</span>
                        <span className="font-semibold tabular-nums">
                          {config.mcqWeight}% / {config.exerciseWeight}%
                        </span>
                      </div>
                      <div className="flex gap-2">
                        {[
                          { mw: 70, label: '70 / 30 (Mặc định)' },
                          { mw: 50, label: '50 / 50' },
                          { mw: 60, label: '60 / 40' },
                        ].map((p) => (
                          <button
                            key={p.mw}
                            type="button"
                            onClick={() => handleRatioPreset(p.mw)}
                            className={`flex-1 py-1.5 text-xs font-medium rounded-md border tabular-nums transition-colors ${
                              config.mcqWeight === p.mw
                                ? 'border-sky-600 bg-sky-50 text-sky-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {config.quizFormat === 'exercise' && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-700">
                        Số bài tập tình huống / thực hành (100% điểm)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={config.exerciseCount}
                        onChange={(e) =>
                          onConfigChange({
                            exerciseCount: Math.max(1, Math.min(8, Number(e.target.value) || 2)),
                          })
                        }
                        className="w-20 px-2.5 py-1 text-sm tabular-nums text-center bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Thông tin chung (Hành chính) */}
            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowAdminMeta((v) => !v)}
                className="flex items-center gap-1.5 text-sm font-medium text-slate-800 hover:text-slate-950"
              >
                {showAdminMeta ? (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                )}
                Thông tin chung (Hành chính)
              </button>
              {showAdminMeta && (
                <div className="space-y-3 mt-3">
                  {curriculum?.adminInfo &&
                    (curriculum.adminInfo.schoolName ||
                      curriculum.adminInfo.teacherName ||
                      curriculum.adminInfo.className) && (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5">
                        Đã tự động điền thông tin từ file Kế hoạch giảng dạy (có thể chỉnh sửa lại nếu cần).
                      </p>
                    )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-600 mb-1">Tên trường</label>
                      <input
                        type="text"
                        value={config.schoolName}
                        onChange={(e) => onConfigChange({ schoolName: e.target.value })}
                        placeholder="Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang"
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">Họ và tên giảng viên</label>
                      <input
                        type="text"
                        value={config.teacherName}
                        onChange={(e) => onConfigChange({ teacherName: e.target.value })}
                        placeholder="Ngô Thị Bến"
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">Lớp</label>
                      <input
                        type="text"
                        value={config.className}
                        onChange={(e) => onConfigChange({ className: e.target.value })}
                        placeholder="VD: CĐN24A"
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {generateError && (
              <div className="flex items-start justify-between gap-3 px-3.5 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{generateError}</span>
                </div>
                <button
                  type="button"
                  onClick={onGenerate}
                  disabled={isGenerating}
                  className="px-3 py-1 text-xs font-semibold text-red-800 bg-white hover:bg-red-100 border border-red-300 rounded-md whitespace-nowrap shrink-0 transition-colors"
                >
                  Thử lại
                </button>
              </div>
            )}

            <p className="text-xs text-slate-500">{sourceHint}</p>

            <button
              type="button"
              onClick={onGenerate}
              disabled={!canGenerate}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {generateStatus ||
                      (config.materialType === 'worksheet'
                        ? 'Đang tạo phiếu học tập...'
                        : 'Đang tạo bài kiểm tra...')}
                  </span>
                </>
              ) : (
                <>
                  {config.materialType === 'worksheet' ? (
                    <BookOpen className="w-4 h-4" />
                  ) : (
                    <ClipboardList className="w-4 h-4" />
                  )}
                  <span>
                    {config.materialType === 'worksheet'
                      ? 'Tạo phiếu học tập bằng AI'
                      : 'Tạo bài kiểm tra bằng AI'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
