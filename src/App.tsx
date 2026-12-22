import { useState, useEffect, useCallback, useRef } from 'react';
import { CheckCircle2, Info, AlertCircle, X, Loader2 } from 'lucide-react';
import type {
  DistributionSettings,
  GeneratedMaterial,
  GenerationConfig,
  HistoryRecord,
  LecturerStep,
  ParsedCurriculum,
  QuizData,
  StudentQuizPayload,
  StudentSubmission,
  WorksheetData,
} from './types.ts';
import { decodeQuizPayload } from './utils/quizCodec.ts';
import {
  buildQuizPayloadFromQuizData,
  buildShortShareUrl,
  generateShortCode,
  loadSharedMaterial,
  saveSharedMaterial,
  saveSharedMaterialLocal,
  type SharedMaterialRecord,
} from './utils/sharedStore.ts';
import {
  LEGACY_SUBMISSIONS_KEY,
  STORAGE_PUBLIC_URL_KEY,
  STORAGE_SUBMISSIONS_KEY,
  STORAGE_WEBHOOK_KEY,
  addDeletedSubmissions,
  getSavedWebhookUrl,
  getSubmissionCompositeKey,
  loadAllSubmissionsFromLocalStorage,
  mergeSubmissionsDedup,
  postDeleteSubmissionsWebhook,
  saveAllSubmissionsToLocalStorage,
  saveWebhookUrl,
} from './utils/submissionStore.ts';
import {
  STORAGE_HISTORY_KEY,
  addHistoryRecord,
  clearAllHistory,
  deleteHistoryRecord,
  loadHistoryFromLocalStorage,
  updateHistoryRecordContent,
} from './utils/historyStore.ts';
import StepSetup from './components/StepSetup.tsx';
import StepPreview from './components/StepPreview.tsx';
import StepGrades from './components/StepGrades.tsx';
import StepHistory from './components/StepHistory.tsx';
import StudentQuizView from './components/StudentQuizView.tsx';
import StudentWorksheetView from './components/StudentWorksheetView.tsx';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'info' | 'error';
}

type StudentRouteState =
  | { active: false }
  | { active: true; view: 'worksheet'; code: string; webhookOverride?: string }
  | { active: true; view: 'quiz-short'; code: string; webhookOverride?: string }
  | { active: true; view: 'quiz-legacy'; mode: 'mobile' | 'desktop'; payload: StudentQuizPayload | null };

function parseAppHash(hash: string): StudentRouteState {
  const qIdx = hash.indexOf('?');
  const searchParams = new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : '');
  const webhookOverride = (searchParams.get('w') || '').trim() || undefined;

  // Short worksheet link: #/p/PHT8A2
  const pMatch = hash.match(/^#\/p\/([A-Za-z0-9_-]+)/);
  if (pMatch) {
    return {
      active: true,
      view: 'worksheet',
      code: decodeURIComponent(pMatch[1]).toUpperCase(),
      webhookOverride,
    };
  }

  // Short quiz link: #/k/KT2X9M
  const kMatch = hash.match(/^#\/k\/([A-Za-z0-9_-]+)/);
  if (kMatch) {
    return {
      active: true,
      view: 'quiz-short',
      code: decodeURIComponent(kMatch[1]).toUpperCase(),
      webhookOverride,
    };
  }

  // Legacy compressed links: #/q?m=1|2&d=... or #/quiz?mode=mobile|desktop&data=...
  const isShortLegacy = hash === '#/q' || hash.startsWith('#/q?');
  const isOldLegacy = hash === '#/quiz' || hash.startsWith('#/quiz?');
  if (!isShortLegacy && !isOldLegacy) {
    return { active: false };
  }
  const qIndex = hash.indexOf('?');
  const search = qIndex >= 0 ? hash.slice(qIndex + 1) : '';
  const params = new URLSearchParams(search);
  const rawMode = params.get('m') ?? params.get('mode');
  const mode: 'mobile' | 'desktop' =
    rawMode === '1' || rawMode === 'mobile' ? 'mobile' : 'desktop';
  const data = params.get('d') ?? params.get('data') ?? '';
  return {
    active: true,
    view: 'quiz-legacy',
    mode,
    payload: decodeQuizPayload(data),
  };
}

function loadSavedSubmissions(): StudentSubmission[] {
  return loadAllSubmissionsFromLocalStorage();
}

export default function App() {
  const [route, setRoute] = useState<StudentRouteState>(() => parseAppHash(window.location.hash));
  const [step, setStep] = useState<LecturerStep>('setup');

  // Shared short-code resolution state (for #/p/:code and #/k/:code)
  const [sharedLoading, setSharedLoading] = useState(false);
  const [resolvedShared, setResolvedShared] = useState<SharedMaterialRecord | null>(null);

  // Step 1 state
  const [planFile, setPlanFile] = useState<File | null>(null);
  const [syllabusFiles, setSyllabusFiles] = useState<File[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState('');
  const [curriculum, setCurriculum] = useState<ParsedCurriculum | null>(null);

  const [config, setConfig] = useState<GenerationConfig>({
    scopeType: 'lesson',
    selectedChapterId: '',
    selectedLessonId: '',
    materialType: 'quiz',
    durationMinutes: 15,
    bloomLevel: 'synthesis',
    quizFormat: 'mcq',
    mcqCount: 10,
    exerciseCount: 2,
    mcqWeight: 70,
    exerciseWeight: 30,
    schoolName: 'Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang',
    className: '',
    teacherName: '',
    customSubject: '',
    customLesson: '',
  });

  const [isGenerating, setIsGenerating] = useState(false);
  const [generateStatus, setGenerateStatus] = useState('');
  const [generateError, setGenerateError] = useState('');

  // Step 2 state
  const [material, setMaterial] = useState<GeneratedMaterial | null>(null);
  const [shortCode, setShortCode] = useState<string>('');
  const [shareSyncState, setShareSyncState] = useState<'idle' | 'syncing' | 'local' | 'server' | 'cloud'>('idle');
  const syncTimerRef = useRef<number | null>(null);
  const [distribution, setDistribution] = useState<DistributionSettings>(() => ({
    durationMinutes: 15,
    shuffleQuestions: true,
    shuffleOptions: true,
    showScoreImmediately: true,
    webhookUrl: getSavedWebhookUrl(),
    publicAppUrl: (() => {
      try {
        return localStorage.getItem(STORAGE_PUBLIC_URL_KEY) || '';
      } catch {
        return '';
      }
    })(),
  }));

  // Step 3 state
  const [submissions, setSubmissions] = useState<StudentSubmission[]>(loadSavedSubmissions);

  // Step 4 (Lịch sử lưu vết) state
  const [history, setHistory] = useState<HistoryRecord[]>(loadHistoryFromLocalStorage);
  const [openQrTrigger, setOpenQrTrigger] = useState<number>(0);

  // Toast
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((text: string, tone: 'success' | 'info' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr && curr.id === id ? null : curr));
    }, 3500);
  }, []);

  // Sync hash routing for student views (#/p/:code, #/k/:code, legacy #/q, #/quiz)
  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseAppHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Load shared material record when student visits #/p/:code or #/k/:code
  useEffect(() => {
    if (!route.active || (route.view !== 'worksheet' && route.view !== 'quiz-short')) {
      setResolvedShared(null);
      setSharedLoading(false);
      return;
    }
    let cancelled = false;
    setSharedLoading(true);
    setResolvedShared(null);
    const expectedKind = route.view === 'worksheet' ? 'worksheet' : 'quiz';
    const savedWebhook =
      route.webhookOverride ||
      (() => {
        try {
          return localStorage.getItem(STORAGE_WEBHOOK_KEY) || '';
        } catch {
          return '';
        }
      })();

    loadSharedMaterial(route.code, expectedKind, savedWebhook)
      .then((rec) => {
        if (!cancelled) {
          setResolvedShared(rec);
          setSharedLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedShared(null);
          setSharedLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [route]);

  // Persist webhookUrl to single canonical key (vktech_webhook_url)
  useEffect(() => {
    saveWebhookUrl(distribution.webhookUrl);
  }, [distribution.webhookUrl]);

  // Persist publicAppUrl
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PUBLIC_URL_KEY, distribution.publicAppUrl);
    } catch {
      // ignore storage quota errors
    }
  }, [distribution.publicAppUrl]);

  // Persist submissions into centralized key (vktech_submissions)
  useEffect(() => {
    saveAllSubmissionsToLocalStorage(submissions);
  }, [submissions]);

  // Listen for cross-tab updates to vktech_submissions, vktech_webhook_url, and vktech_history
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_SUBMISSIONS_KEY) {
        if (!e.newValue) {
          setSubmissions([]);
          return;
        }
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setSubmissions(mergeSubmissionsDedup(parsed, []));
          }
        } catch {
          // ignore invalid JSON
        }
      } else if (e.key === STORAGE_WEBHOOK_KEY) {
        const nextHook = (e.newValue || '').trim();
        setDistribution((prev) =>
          prev.webhookUrl === nextHook ? prev : { ...prev, webhookUrl: nextHook },
        );
      } else if (e.key === STORAGE_HISTORY_KEY) {
        setHistory(loadHistoryFromLocalStorage());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleAddSyllabusFiles = (files: File[]) => {
    setSyllabusFiles((prev) => {
      const existingKeys = new Set(prev.map((f) => `${f.name}-${f.size}`));
      const uniqueNew = files.filter((f) => !existingKeys.has(`${f.name}-${f.size}`));
      if (uniqueNew.length < files.length) {
        notify('Một số tệp đã tồn tại trong danh sách nên không thêm trùng.', 'info');
      }
      return [...prev, ...uniqueNew];
    });
  };

  const handleRemoveSyllabusFile = (index: number) => {
    setSyllabusFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const parseApiJsonResponse = (rawText: string, label: string): Record<string, unknown> => {
    const trimmed = rawText.trim();
    if (!trimmed) return {};
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      const lower = trimmed.toLowerCase();
      if (lower.includes('<title>cookie check</title>') || lower.includes('cookie check')) {
        throw new Error(
          'Phiên xem trước (Cookie check) vừa hết hạn nên trình duyệt tạm chặn gửi tệp. Hãy nhấn tải lại trang (F5) rồi thử lại.',
        );
      }
      if (lower.startsWith('<!doctype') || lower.startsWith('<html')) {
        throw new Error(
          `Máy chủ trả về trang HTML thay vì JSON khi ${label} (phiên có thể đang khởi động lại). Hãy nhấn F5 tải lại trang rồi thử lại.`,
        );
      }
      throw new Error(
        `Máy chủ trả về dữ liệu không đúng định dạng JSON khi ${label}. Vui lòng thử lại.`,
      );
    }
  };

  const toFriendlyFetchError = (err: unknown, fallback: string): string => {
    if (err instanceof TypeError && err.message.toLowerCase().includes('failed to fetch')) {
      return 'Không kết nối được tới máy chủ. Phiên xem trước có thể vừa làm mới hoặc mất mạng tạm thời — hãy tải lại trang (F5) rồi thử lại.';
    }
    return err instanceof Error ? err.message : fallback;
  };

  const handleAnalyzeDocuments = async () => {
    setIsAnalyzing(true);
    setAnalyzeError('');
    try {
      const formData = new FormData();
      if (planFile) {
        formData.append('teachingPlan', planFile);
      }
      syllabusFiles.forEach((f) => {
        formData.append('syllabusFiles', f);
      });

      const response = await fetch('/api/analyze-documents', {
        method: 'POST',
        credentials: 'same-origin',
        body: formData,
      });
      const rawText = await response.text();
      const data = parseApiJsonResponse(rawText, 'phân tích tài liệu');
      if (!response.ok) {
        const msg =
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : 'Không thể phân tích tài liệu.';
        throw new Error(msg);
      }
      const parsed = data as unknown as ParsedCurriculum;
      const validChapters = Array.isArray(parsed.chapters)
        ? parsed.chapters.filter((ch) => Array.isArray(ch.lessons) && ch.lessons.length > 0)
        : [];
      if (validChapters.length === 0) {
        throw new Error('Không tìm thấy cấu trúc Chương/Bài học trong tài liệu đã tải.');
      }
      const normalizedParsed: ParsedCurriculum = { ...parsed, chapters: validChapters };
      setCurriculum(normalizedParsed);
      const firstChapter = validChapters[0];
      const firstLesson = firstChapter?.lessons[0];
      const extractedAdmin = parsed.adminInfo;
      const autoFilledFields: string[] = [];
      if (extractedAdmin?.schoolName) autoFilledFields.push('Tên trường');
      if (extractedAdmin?.teacherName) autoFilledFields.push('Giảng viên');
      if (extractedAdmin?.className) autoFilledFields.push('Lớp');
      setConfig((prev) => ({
        ...prev,
        selectedChapterId: firstChapter?.id || '',
        selectedLessonId: firstLesson?.id || '',
        ...(extractedAdmin?.schoolName ? { schoolName: extractedAdmin.schoolName } : {}),
        ...(extractedAdmin?.teacherName ? { teacherName: extractedAdmin.teacherName } : {}),
        ...(extractedAdmin?.className ? { className: extractedAdmin.className } : {}),
      }));
      notify(
        autoFilledFields.length > 0
          ? `Đã phân tích ${validChapters.length} chương và tự điền: ${autoFilledFields.join(', ')}.`
          : `Đã phân tích xong ${validChapters.length} chương từ tài liệu gốc.`,
        'success',
      );
    } catch (err) {
      console.warn('[VKTECH-QuizLab] handleAnalyzeDocuments:', err);
      setAnalyzeError(toFriendlyFetchError(err, 'Đã xảy ra lỗi khi phân tích tài liệu.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleGenerateMaterial = async () => {
    const hasFiles = Boolean(planFile || syllabusFiles.length > 0);
    const hasCustomTopic = Boolean(config.customLesson.trim() || config.customSubject.trim());

    if (!curriculum && !hasFiles && !hasCustomTopic) {
      setGenerateError(
        'Vui lòng tải ít nhất 1 tệp tài liệu hoặc nhập Tên bài học / Chủ đề trước khi tạo.',
      );
      return;
    }

    const chapter = curriculum
      ? curriculum.chapters.find((c) => c.id === config.selectedChapterId) || curriculum.chapters[0]
      : null;

    const targetLessons = chapter
      ? config.scopeType === 'chapter'
        ? chapter.lessons
        : chapter.lessons.filter((l) => l.id === config.selectedLessonId)
      : [];

    const safeLessons =
      targetLessons.length > 0
        ? targetLessons
        : chapter?.lessons?.[0]
          ? [chapter.lessons[0]]
          : [];

    const subjectName = curriculum
      ? curriculum.subjectName
      : config.customSubject.trim() || 'Môn học / Mô-đun chuyên ngành';

    const scopeTitle = curriculum
      ? config.scopeType === 'chapter'
        ? chapter?.title || 'Nội dung chương'
        : safeLessons[0]?.title || chapter?.title || 'Nội dung bài học'
      : config.customLesson.trim() ||
        config.customSubject.trim() ||
        'Nội dung theo tài liệu đã tải lên';

    setIsGenerating(true);
    setGenerateError('');
    setGenerateStatus(
      config.materialType === 'worksheet'
        ? 'Đang tạo phiếu học tập...'
        : 'Đang tạo bài kiểm tra...',
    );

    try {
      const payload = {
        sourceContextId: curriculum?.sourceContextId,
        subjectName,
        scopeType: config.scopeType,
        scopeTitle,
        targetLessons: safeLessons.map((l) => ({
          title: l.title,
          objectives: l.objectives,
          topics: l.topics,
        })),
        config: {
          materialType: config.materialType,
          durationMinutes: config.durationMinutes,
          bloomLevel: config.bloomLevel,
          quizFormat: config.quizFormat,
          mcqCount: config.mcqCount,
          exerciseCount: config.exerciseCount,
          mcqWeight: config.mcqWeight,
          exerciseWeight: config.exerciseWeight,
          schoolName: config.schoolName,
          className: config.className,
          teacherName: config.teacherName,
        },
      };

      let response: Response;
      if (!curriculum && hasFiles) {
        const formData = new FormData();
        formData.append('payload', JSON.stringify(payload));
        if (planFile) {
          formData.append('teachingPlan', planFile);
        }
        syllabusFiles.forEach((f) => {
          formData.append('syllabusFiles', f);
        });
        response = await fetch('/api/generate-material', {
          method: 'POST',
          credentials: 'same-origin',
          body: formData,
        });
      } else {
        response = await fetch('/api/generate-material', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      const rawText = await response.text();
      const parsedBody = parseApiJsonResponse(rawText, 'tạo học liệu');

      if (!response.ok) {
        const errMsg =
          typeof parsedBody.error === 'string' && parsedBody.error.trim()
            ? parsedBody.error
            : `Không thể tạo tài liệu (mã lỗi ${response.status}). Vui lòng thử lại.`;
        console.warn('[VKTECH-QuizLab] Generate API error:', response.status, parsedBody);
        throw new Error(errMsg);
      }

      const generated = parsedBody as unknown as GeneratedMaterial;
      if (!generated || (generated.kind !== 'worksheet' && generated.kind !== 'quiz')) {
        throw new Error('Cấu trúc dữ liệu trả về không hợp lệ. Vui lòng nhấn "Thử lại".');
      }

      const newCode = generateShortCode(generated.kind);
      const nextDuration =
        generated.kind === 'quiz' ? generated.durationMinutes : distribution.durationMinutes;

      setMaterial(generated);
      setShortCode(newCode);
      if (generated.kind === 'quiz') {
        setDistribution((prev) => ({
          ...prev,
          durationMinutes: generated.durationMinutes,
        }));
      }

      // Immediately save short-code record (localStorage + Express server + Google Sheets if configured)
      setShareSyncState('syncing');
      saveSharedMaterial({
        code: newCode,
        kind: generated.kind,
        material: generated,
        webhookUrl: distribution.webhookUrl,
        durationMinutes: nextDuration,
        createdAt: new Date().toISOString(),
      }).then((res) => {
        setShareSyncState(
          res.savedCloud ? 'cloud' : res.savedServer ? 'server' : 'local',
        );
      });

      // Automatically archive generated material into vktech_history
      setHistory(addHistoryRecord(generated, newCode, nextDuration));

      setStep('preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      notify(
        generated.kind === 'worksheet'
          ? 'Đã tạo xong Phiếu học tập chuẩn sư phạm.'
          : 'Đã tạo xong Bài kiểm tra và Đáp án/Biểu điểm.',
        'success',
      );
    } catch (err) {
      console.warn('[VKTECH-QuizLab] handleGenerateMaterial:', err);
      setGenerateError(
        toFriendlyFetchError(
          err,
          'Đã xảy ra lỗi khi tạo học liệu bằng AI. Vui lòng nhấn "Thử lại".',
        ),
      );
    } finally {
      setIsGenerating(false);
      setGenerateStatus('');
    }
  };

  const handleMergeSubmissions = useCallback((incoming: StudentSubmission[]) => {
    setSubmissions((prev) => mergeSubmissionsDedup(prev, incoming));
  }, []);

  const handleSaveSingleSubmission = useCallback(
    (sub: StudentSubmission) => {
      handleMergeSubmissions([sub]);
    },
    [handleMergeSubmissions],
  );

  const handleDeleteSubmissionsBatch = useCallback(
    (targets: StudentSubmission[]) => {
      if (targets.length === 0) return;
      addDeletedSubmissions(targets);
      const removedIds = new Set(targets.map((t) => t.id));
      const removedCks = new Set(targets.map((t) => getSubmissionCompositeKey(t)));
      setSubmissions((prev) =>
        prev.filter(
          (item) => !removedIds.has(item.id) && !removedCks.has(getSubmissionCompositeKey(item)),
        ),
      );
      if (distribution.webhookUrl.trim()) {
        void postDeleteSubmissionsWebhook(distribution.webhookUrl, {
          ids: targets.map((t) => t.id).filter(Boolean),
          keys: targets.map((t) => ({
            studentId: t.studentId,
            examTitle: t.quizTitle,
            submittedAt: t.submittedAt,
          })),
        });
      }
    },
    [distribution.webhookUrl],
  );

  const handleDeleteSingleSubmission = useCallback(
    (target: StudentSubmission) => {
      handleDeleteSubmissionsBatch([target]);
    },
    [handleDeleteSubmissionsBatch],
  );

  const handleRestoreHistoryItem = useCallback(
    (record: HistoryRecord, openQr: boolean) => {
      const code = record.shortCode || generateShortCode(record.content.kind);
      setMaterial(record.content);
      setShortCode(code);
      setDistribution((prev) => {
        const nextDist = {
          ...prev,
          durationMinutes: record.durationMinutes || record.content.durationMinutes || 15,
        };
        saveSharedMaterialLocal({
          code,
          kind: record.content.kind,
          material: record.content,
          webhookUrl: (nextDist.webhookUrl || '').trim() || undefined,
          durationMinutes: nextDist.durationMinutes,
          createdAt: record.createdIso || new Date().toISOString(),
        });
        return nextDist;
      });
      setShareSyncState('local');
      if (openQr) {
        setOpenQrTrigger((n) => n + 1);
      }
      setStep('preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [],
  );

  const persistCurrentShare = useCallback(
    (targetMaterial: GeneratedMaterial, targetCode: string, targetDist: DistributionSettings) => {
      if (!targetCode) return;
      setShareSyncState('syncing');
      saveSharedMaterial({
        code: targetCode,
        kind: targetMaterial.kind,
        material: targetMaterial,
        webhookUrl: targetDist.webhookUrl,
        durationMinutes:
          targetMaterial.kind === 'quiz'
            ? targetDist.durationMinutes
            : targetMaterial.durationMinutes,
        createdAt: new Date().toISOString(),
      }).then((res) => {
        setShareSyncState(res.savedCloud ? 'cloud' : res.savedServer ? 'server' : 'local');
      });
    },
    [],
  );

  const scheduleShareSync = useCallback(
    (targetMaterial: GeneratedMaterial, targetCode: string, targetDist: DistributionSettings) => {
      if (!targetCode) return;
      // Save locally synchronously so clicking Copy Link / Mở link immediately embeds latest webhookUrl
      saveSharedMaterialLocal({
        code: targetCode,
        kind: targetMaterial.kind,
        material: targetMaterial,
        webhookUrl: (targetDist.webhookUrl || '').trim() || undefined,
        durationMinutes:
          targetMaterial.kind === 'quiz'
            ? targetDist.durationMinutes
            : targetMaterial.durationMinutes,
        createdAt: new Date().toISOString(),
      });
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        persistCurrentShare(targetMaterial, targetCode, targetDist);
      }, 600);
    },
    [persistCurrentShare],
  );

  const handleOpenTestQuiz = (url: string) => {
    const hashIdx = url.indexOf('#/');
    if (hashIdx >= 0) {
      window.location.hash = url.slice(hashIdx);
    }
  };

  // === STUDENT ROUTES (#/p/:code, #/k/:code, legacy #/q, #/quiz): HIDE ENTIRE LECTURER UI ===
  if (route.active) {
    const exitHome = () => {
      window.location.hash = '';
    };

    if (route.view === 'quiz-legacy') {
      return (
        <StudentQuizView
          payload={route.payload}
          mode={route.mode}
          onSaveLocalSubmission={handleSaveSingleSubmission}
          onExitToLecturer={exitHome}
        />
      );
    }

    if (sharedLoading) {
      return (
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 gap-3 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-sky-700" />
          <p className="text-sm font-medium">
            {route.view === 'worksheet'
              ? 'Đang tải Phiếu học tập...'
              : 'Đang tải Bài kiểm tra...'}
          </p>
        </div>
      );
    }

    if (route.view === 'worksheet') {
      const ws =
        resolvedShared?.kind === 'worksheet'
          ? (resolvedShared.material as WorksheetData)
          : null;
      return (
        <StudentWorksheetView
          worksheet={ws}
          webhookUrl={route.webhookOverride || resolvedShared?.webhookUrl}
          onSaveLocalSubmission={handleSaveSingleSubmission}
          onExitToLecturer={exitHome}
        />
      );
    }

    // route.view === 'quiz-short'
    const quizData =
      resolvedShared?.kind === 'quiz' ? (resolvedShared.material as QuizData) : null;
    const quizPayload = quizData
      ? buildQuizPayloadFromQuizData(
          quizData,
          resolvedShared?.durationMinutes,
          route.webhookOverride || resolvedShared?.webhookUrl,
        )
      : null;
    return (
      <StudentQuizView
        payload={quizPayload}
        mode={window.innerWidth < 768 ? 'mobile' : 'desktop'}
        onSaveLocalSubmission={handleSaveSingleSubmission}
        onExitToLecturer={exitHome}
      />
    );
  }

  const navItems: Array<{ key: LecturerStep; label: string }> = [
    { key: 'setup', label: '01. Tài liệu & Cấu hình' },
    { key: 'preview', label: '02. Xem trước & Phát bài' },
    { key: 'grades', label: '03. Tổng kết điểm lớp' },
    { key: 'history', label: 'Lịch sử lưu vết' },
  ];

  const handleHeaderAction = () => {
    if (material && shortCode) {
      const shareUrl = buildShortShareUrl(
        material.kind,
        shortCode,
        distribution.publicAppUrl,
        distribution.webhookUrl,
      );
      handleOpenTestQuiz(shareUrl);
    } else {
      setStep('setup');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-4 md:gap-8 no-print">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => setStep('setup')}
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          VKTECH-QuizLab
        </button>

        {/* Zone 2: Clean single-line workflow navigation */}
        <nav
          aria-label="Quy trình giảng viên"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const active = step === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setStep(item.key)}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-sky-700 text-sky-800 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleHeaderAction}
            className="px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {material?.kind === 'quiz' ? 'Mở làm bài thử' : 'Soạn học liệu mới'}
          </button>
        </div>
      </header>

      {/* Mobile step switcher */}
      <div className="md:hidden bg-white border-b border-slate-200 px-3 py-2 flex gap-1 overflow-x-auto no-print">
        {navItems.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setStep(item.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
              step === item.key
                ? 'bg-sky-50 text-sky-800 font-semibold'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main workspace */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-7">
        {step === 'setup' && (
          <StepSetup
            planFile={planFile}
            syllabusFiles={syllabusFiles}
            onPlanFileChange={setPlanFile}
            onAddSyllabusFiles={handleAddSyllabusFiles}
            onRemoveSyllabusFile={handleRemoveSyllabusFile}
            onAnalyze={handleAnalyzeDocuments}
            isAnalyzing={isAnalyzing}
            analyzeError={analyzeError}
            curriculum={curriculum}
            config={config}
            onConfigChange={(patch) => {
              setConfig((prev) => ({ ...prev, ...patch }));
              if (
                patch.schoolName !== undefined ||
                patch.className !== undefined ||
                patch.teacherName !== undefined
              ) {
                setMaterial((curr) => {
                  if (!curr) return curr;
                  return {
                    ...curr,
                    ...(patch.schoolName !== undefined ? { schoolName: patch.schoolName } : {}),
                    ...(patch.className !== undefined ? { className: patch.className } : {}),
                    ...(patch.teacherName !== undefined ? { teacherName: patch.teacherName } : {}),
                  };
                });
              }
            }}
            onGenerate={handleGenerateMaterial}
            isGenerating={isGenerating}
            generateStatus={generateStatus}
            generateError={generateError}
          />
        )}

        {step === 'preview' && (
          <StepPreview
            material={material}
            shortCode={shortCode}
            shareSyncState={shareSyncState}
            onResyncShare={() => {
              if (material && shortCode) {
                persistCurrentShare(material, shortCode, distribution);
                notify('Đã gửi yêu cầu đồng bộ lên Google Sheets & máy chủ.', 'success');
              }
            }}
            onUpdateMaterial={(next) => {
              setMaterial(next);
              scheduleShareSync(next, shortCode, distribution);
              if (shortCode) {
                setHistory(updateHistoryRecordContent(shortCode, next));
              }
            }}
            onGoToSetup={() => setStep('setup')}
            distribution={distribution}
            onUpdateDistribution={(patch) => {
              setDistribution((prev) => {
                const nextDist = { ...prev, ...patch };
                if (
                  material &&
                  shortCode &&
                  (patch.webhookUrl !== undefined || patch.durationMinutes !== undefined)
                ) {
                  scheduleShareSync(material, shortCode, nextDist);
                }
                return nextDist;
              });
            }}
            onOpenTestQuiz={handleOpenTestQuiz}
            onNotify={notify}
            openQrTrigger={openQrTrigger}
          />
        )}

        {step === 'grades' && (
          <StepGrades
            submissions={submissions}
            webhookUrl={distribution.webhookUrl}
            onWebhookUrlChange={(url) =>
              setDistribution((prev) => {
                const nextDist = { ...prev, webhookUrl: url };
                if (material && shortCode) {
                  scheduleShareSync(material, shortCode, nextDist);
                }
                return nextDist;
              })
            }
            onMergeSubmissions={handleMergeSubmissions}
            onDeleteSubmission={handleDeleteSingleSubmission}
            onDeleteFilteredSubmissions={handleDeleteSubmissionsBatch}
            onClearSubmissions={() => {
              if (submissions.length > 0) {
                addDeletedSubmissions(submissions);
              }
              setSubmissions([]);
              try {
                localStorage.removeItem(LEGACY_SUBMISSIONS_KEY);
              } catch {
                // ignore
              }
              if (distribution.webhookUrl.trim()) {
                void postDeleteSubmissionsWebhook(distribution.webhookUrl, { deleteAll: true });
              }
            }}
            onNotify={notify}
          />
        )}

        {step === 'history' && (
          <StepHistory
            history={history}
            onOpenPreview={(record) => handleRestoreHistoryItem(record, false)}
            onOpenQrShare={(record) => handleRestoreHistoryItem(record, true)}
            onDeleteRecord={(id) => setHistory(deleteHistoryRecord(id))}
            onClearAll={() => {
              clearAllHistory();
              setHistory([]);
            }}
            onGoToSetup={() => setStep('setup')}
            onNotify={notify}
          />
        )}
      </main>

      {/* Quiet footer */}
      <footer className="border-t border-slate-200 bg-white px-4 sm:px-6 py-4 no-print">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>VKTECH-QuizLab · Trình tạo phiếu học tập &amp; bài kiểm tra cho giảng viên trường nghề</span>
          <span>Dữ liệu đề thi nén an toàn qua liên kết và mã QR</span>
        </div>
      </footer>

      {/* Toast notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm no-print">
          <div
            className={`flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm ${
              toast.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : toast.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
            ) : toast.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
            )}
            <span className="flex-1 leading-snug">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Đóng thông báo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
