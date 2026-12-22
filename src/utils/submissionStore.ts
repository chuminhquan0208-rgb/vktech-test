import type { DocTypeLabel, StudentSubmission, SubmissionRecord } from '../types.ts';

export const STORAGE_WEBHOOK_KEY = 'vktech_webhook_url';
export const LEGACY_WEBHOOK_KEY = 'vktech_quizlab_webhook_url';
export const STORAGE_PUBLIC_URL_KEY = 'vktech_quizlab_public_url';
export const STORAGE_SUBMISSIONS_KEY = 'vktech_submissions';
export const LEGACY_SUBMISSIONS_KEY = 'vktech_quizlab_submissions';
export const STORAGE_AUTO_REFRESH_KEY = 'vktech_grades_auto_refresh';
export const STORAGE_DELETED_IDS_KEY = 'vktech_deleted_submission_ids';

export function getSavedWebhookUrl(): string {
  try {
    const current = (localStorage.getItem(STORAGE_WEBHOOK_KEY) || '').trim();
    if (current) return current;
    const legacy = (localStorage.getItem(LEGACY_WEBHOOK_KEY) || '').trim();
    if (legacy) {
      localStorage.setItem(STORAGE_WEBHOOK_KEY, legacy);
      return legacy;
    }
    return '';
  } catch {
    return '';
  }
}

export function saveWebhookUrl(url: string): void {
  try {
    const trimmed = (url || '').trim();
    localStorage.setItem(STORAGE_WEBHOOK_KEY, trimmed);
    if (!trimmed) {
      localStorage.removeItem(LEGACY_WEBHOOK_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function isValidAppsScriptExecUrl(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.includes('script.google.com') &&
      parsed.pathname.endsWith('/exec')
    );
  } catch {
    return false;
  }
}

export function getLocalDateString(isoOrDate?: string | Date): string {
  try {
    const d = isoOrDate ? new Date(isoOrDate) : new Date();
    if (Number.isNaN(d.getTime())) {
      const now = new Date();
      return formatDateYmd(now);
    }
    return formatDateYmd(d);
  } catch {
    return formatDateYmd(new Date());
  }
}

function formatDateYmd(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function inferDocType(sub: Pick<StudentSubmission, 'docType' | 'quizTitle'>): DocTypeLabel {
  if (sub.docType === 'Phiếu học tập' || sub.docType === 'Bài kiểm tra') {
    return sub.docType;
  }
  const title = (sub.quizTitle || '').toLowerCase();
  if (title.includes('phiếu học tập') || title.startsWith('[pht]')) {
    return 'Phiếu học tập';
  }
  return 'Bài kiểm tra';
}

function canonicalSubmittedKey(iso: string): string {
  const raw = (iso || '').trim();
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (!Number.isNaN(ts)) {
    // Round to nearest second to match across ISO / Sheets timestamp formatting
    return String(Math.floor(ts / 1000));
  }
  return raw.toLowerCase();
}

function isStableSubmissionId(id: string | undefined): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  return !trimmed.startsWith('imp-') && !trimmed.startsWith('wh-');
}

export function getSubmissionCompositeKey(s: Pick<StudentSubmission, 'studentId' | 'quizTitle' | 'submittedAt'>): string {
  return `${(s.studentId || '').trim().toLowerCase()}|${(s.quizTitle || '').trim().toLowerCase()}|${canonicalSubmittedKey(s.submittedAt)}`;
}

export function loadDeletedSubmissionKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_DELETED_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map((x) => String(x))) : new Set();
  } catch {
    return new Set();
  }
}

export function saveDeletedSubmissionKeys(keys: Set<string>): void {
  try {
    // Cap at 5000 keys to avoid bloating localStorage
    const arr = Array.from(keys);
    localStorage.setItem(STORAGE_DELETED_IDS_KEY, JSON.stringify(arr.slice(-5000)));
  } catch {
    // ignore quota errors
  }
}

export function addDeletedSubmissions(records: StudentSubmission[]): Set<string> {
  const keys = loadDeletedSubmissionKeys();
  for (const r of records) {
    if (isStableSubmissionId(r.id)) {
      keys.add(`id:${r.id.trim()}`);
    }
    const comp = getSubmissionCompositeKey(r);
    if (comp) {
      keys.add(`ck:${comp}`);
    }
  }
  saveDeletedSubmissionKeys(keys);
  return keys;
}

export function isSubmissionDeleted(
  s: Pick<StudentSubmission, 'id' | 'studentId' | 'quizTitle' | 'submittedAt'>,
  deletedKeys?: Set<string>,
): boolean {
  const set = deletedKeys ?? loadDeletedSubmissionKeys();
  if (set.size === 0) return false;
  if (isStableSubmissionId(s.id) && set.has(`id:${s.id.trim()}`)) return true;
  return set.has(`ck:${getSubmissionCompositeKey(s)}`);
}

export function mergeSubmissionsDedup(
  existing: StudentSubmission[],
  incoming: StudentSubmission[],
  respectDeleted = true,
): StudentSubmission[] {
  const deletedKeys = respectDeleted ? loadDeletedSubmissionKeys() : new Set<string>();
  const byComposite = new Set<string>();
  const byId = new Set<string>();

  const register = (s: StudentSubmission) => {
    if (isStableSubmissionId(s.id)) {
      byId.add(s.id.trim());
    }
    byComposite.add(getSubmissionCompositeKey(s));
  };

  const result: StudentSubmission[] = [];

  // Prefer existing items first, then append strictly new incoming records
  for (const s of existing) {
    const normalized: StudentSubmission = {
      ...s,
      docType: inferDocType(s),
      examDate: s.examDate || getLocalDateString(s.submittedAt),
    };
    if (respectDeleted && isSubmissionDeleted(normalized, deletedKeys)) continue;
    const comp = getSubmissionCompositeKey(normalized);
    const hasId = isStableSubmissionId(normalized.id) && byId.has(normalized.id.trim());
    if (hasId || byComposite.has(comp)) continue;
    register(normalized);
    result.push(normalized);
  }

  for (const s of incoming) {
    const normalized: StudentSubmission = {
      ...s,
      docType: inferDocType(s),
      examDate: s.examDate || getLocalDateString(s.submittedAt),
    };
    if (respectDeleted && isSubmissionDeleted(normalized, deletedKeys)) continue;
    const comp = getSubmissionCompositeKey(normalized);
    const hasId = isStableSubmissionId(normalized.id) && byId.has(normalized.id.trim());
    if (hasId || byComposite.has(comp)) continue;
    register(normalized);
    result.push(normalized);
  }

  return result.sort((a, b) => {
    const ta = Date.parse(a.submittedAt);
    const tb = Date.parse(b.submittedAt);
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
}

function readJsonArray(key: string): StudentSubmission[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StudentSubmission[]) : [];
  } catch {
    return [];
  }
}

export function loadAllSubmissionsFromLocalStorage(): StudentSubmission[] {
  const current = readJsonArray(STORAGE_SUBMISSIONS_KEY);
  const legacy = readJsonArray(LEGACY_SUBMISSIONS_KEY);
  if (legacy.length === 0) {
    return mergeSubmissionsDedup(current, []);
  }
  const merged = mergeSubmissionsDedup(current, legacy);
  saveAllSubmissionsToLocalStorage(merged);
  return merged;
}

export function saveAllSubmissionsToLocalStorage(list: StudentSubmission[]): void {
  try {
    localStorage.setItem(STORAGE_SUBMISSIONS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveSubmissionToLocalStorage(record: StudentSubmission): StudentSubmission[] {
  const existing = loadAllSubmissionsFromLocalStorage();
  const merged = mergeSubmissionsDedup([record], existing);
  saveAllSubmissionsToLocalStorage(merged);
  return merged;
}

export function buildWebhookSubmissionPayload(record: StudentSubmission): SubmissionRecord {
  const docType = inferDocType(record);
  const examDate = record.examDate || getLocalDateString(record.submittedAt);
  const mergedAnswers: Record<string, number | string> = {};
  if (record.answers) {
    Object.entries(record.answers).forEach(([k, v]) => {
      mergedAnswers[`q_${Number(k) + 1}`] = v;
    });
  }
  if (record.exerciseAnswers) {
    Object.entries(record.exerciseAnswers).forEach(([k, v]) => {
      mergedAnswers[`ex_${Number(k) + 1}`] = v;
    });
  }
  return {
    // Standard SubmissionRecord fields
    id: record.id,
    examTitle: record.quizTitle,
    subjectName: (record.subjectName || '').trim(),
    docType,
    studentId: record.studentId,
    studentName: record.fullName,
    className: record.className,
    correctCount: record.correctCount,
    totalQuestions: record.totalMcq,
    score: Number(Number(record.score || 0).toFixed(2)),
    durationSeconds: record.timeSpentSeconds,
    tabSwitchCount: record.tabLeaves,
    answers: mergedAnswers,
    submittedAt: record.submittedAt,
    examDate,
    // Backward-compatible legacy keys for existing Apps Script deployments
    fullName: record.fullName,
    quizTitle: record.quizTitle,
    totalMcq: record.totalMcq,
    timeSpentSeconds: record.timeSpentSeconds,
    tabLeaves: record.tabLeaves,
    ...(record.exerciseAnswers ? { exerciseAnswers: record.exerciseAnswers } : {}),
  };
}

function isValidHttpsWebhook(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export interface WebhookPostResult {
  sent: boolean;
  attempts: number;
  error?: string;
}

/**
 * Send submission record to Google Apps Script Webhook using no-cors POST
 * with text/plain;charset=utf-8 and automatic 1-time retry on network failure.
 */
export async function postSubmissionWithRetry(
  webhookUrl: string,
  record: StudentSubmission,
): Promise<WebhookPostResult> {
  const trimmed = (webhookUrl || '').trim();
  if (!trimmed) {
    return { sent: false, attempts: 0, error: 'Chưa cấu hình URL Google Apps Script Webhook.' };
  }
  if (!isValidHttpsWebhook(trimmed)) {
    return { sent: false, attempts: 0, error: 'URL Webhook phải bắt đầu bằng https://.' };
  }

  const body = JSON.stringify(buildWebhookSubmissionPayload(record));
  const maxAttempts = 2; // Initial try + 1 automatic retry

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    try {
      await fetch(trimmed, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      return { sent: true, attempts: attempt };
    } catch (err) {
      window.clearTimeout(timer);
      if (attempt < maxAttempts) {
        await sleep(600);
        continue;
      }
      return {
        sent: false,
        attempts: attempt,
        error:
          err instanceof Error
            ? `Không thể gửi lên Google Sheets sau ${attempt} lần thử (${err.message}).`
            : 'Không thể kết nối tới Google Sheets Webhook.',
      };
    }
  }

  return { sent: false, attempts: maxAttempts };
}

export interface WebhookFetchResult {
  ok: boolean;
  rows: Record<string, unknown>[];
  error?: string;
}

function extractRowsFromPayload(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json as Record<string, unknown>[];
  if (json && typeof json === 'object') {
    const obj = json as { data?: unknown; rows?: unknown; results?: unknown };
    if (Array.isArray(obj.data)) return obj.data as Record<string, unknown>[];
    if (Array.isArray(obj.rows)) return obj.rows as Record<string, unknown>[];
    if (Array.isArray(obj.results)) return obj.results as Record<string, unknown>[];
  }
  return [];
}

/**
 * Pull student submissions from Google Sheets Webhook via GET ?action=getResults.
 * Tries direct browser GET first (works on pure static hosting like Vercel/Netlify),
 * then falls back to server proxy /api/fetch-sheet-grades if CORS blocks direct read.
 */
export async function fetchSubmissionsFromWebhook(
  webhookUrl: string,
): Promise<WebhookFetchResult> {
  const trimmed = (webhookUrl || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      rows: [],
      error: 'Vui lòng nhập URL Google Apps Script Webhook trước khi đồng bộ.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { ok: false, rows: [], error: 'Định dạng URL Webhook không hợp lệ.' };
  }

  const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
  if (parsedUrl.protocol !== 'https:' || !allowedHosts.includes(parsedUrl.hostname)) {
    return {
      ok: false,
      rows: [],
      error: 'Chỉ hỗ trợ URL Google Apps Script (https://script.google.com/...).',
    };
  }

  // 1. Direct GET ?action=getResults&t=... (cache-busted, works on static hosting like Vercel/Netlify)
  let directError = '';
  try {
    const targetUrl = new URL(parsedUrl.toString());
    targetUrl.searchParams.set('action', 'getResults');
    targetUrl.searchParams.set('t', String(Date.now()));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    const res = await fetch(targetUrl.toString(), {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      redirect: 'follow',
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (res.ok) {
      const text = await res.text();
      if (text.trim()) {
        const json = JSON.parse(text) as unknown;
        if (json && typeof json === 'object' && 'ok' in json && (json as { ok?: boolean }).ok === false) {
          directError = String((json as { error?: string }).error || 'Webhook trả về trạng thái lỗi.');
          return { ok: false, rows: [], error: directError };
        }
        return { ok: true, rows: extractRowsFromPayload(json) };
      }
      return { ok: true, rows: [] };
    }
    directError = `Google Sheets trả về mã ${res.status}.`;
  } catch (err) {
    directError = err instanceof Error ? err.message : '';
  }

  // 2. Fallback: Express server proxy /api/fetch-sheet-grades
  try {
    const res = await fetch('/api/fetch-sheet-grades', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookUrl: trimmed }),
    });
    const text = await res.text();
    let data: { rows?: unknown; error?: string } = {};
    if (text.trim()) {
      try {
        data = JSON.parse(text) as { rows?: unknown; error?: string };
      } catch {
        return {
          ok: false,
          rows: [],
          error: 'Phản hồi đồng bộ chưa đúng định dạng JSON. Hãy kiểm tra quyền truy cập Apps Script là "Mọi người" và URL kết thúc bằng /exec.',
        };
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        rows: [],
        error: data.error || `Không thể đồng bộ dữ liệu từ Google Sheets (mã ${res.status}).`,
      };
    }
    return { ok: true, rows: extractRowsFromPayload(data) };
  } catch (err) {
    const detail = directError || (err instanceof Error ? err.message : '');
    return {
      ok: false,
      rows: [],
      error: detail
        ? `Không thể kết nối tới Google Sheets Webhook (${detail}).`
        : 'Không thể kết nối tới Google Sheets Webhook. Vui lòng kiểm tra mạng và quyền truy cập Apps Script.',
    };
  }
}

export interface WebhookTestResult {
  ok: boolean;
  message: string;
}

/**
 * Test connectivity to a Google Apps Script /exec Webhook via GET.
 */
export async function testWebhookConnection(webhookUrl: string): Promise<WebhookTestResult> {
  const trimmed = (webhookUrl || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Vui lòng dán URL Google Apps Script Webhook (/exec) trước khi kiểm tra.',
    };
  }
  if (!isValidAppsScriptExecUrl(trimmed)) {
    return {
      ok: false,
      message:
        'URL chưa đúng định dạng Apps Script (/exec). Vui lòng sao chép link có dạng https://script.google.com/macros/s/.../exec.',
    };
  }
  const result = await fetchSubmissionsFromWebhook(trimmed);
  if (result.ok) {
    return {
      ok: true,
      message: 'Kết nối Google Sheets thành công!',
    };
  }
  return {
    ok: false,
    message:
      "Không kết nối được — vui lòng kiểm tra lại quyền truy cập 'Bất kỳ ai (Anyone)'",
  };
}

/**
 * Notify Google Apps Script Webhook to delete specific submission rows (best-effort no-cors POST).
 * Combined with local tombstone deletedIds, deleted rows will never reappear after sync.
 */
export async function postDeleteSubmissionsWebhook(
  webhookUrl: string,
  options: { ids?: string[]; keys?: Array<{ studentId: string; examTitle: string; submittedAt: string }>; deleteAll?: boolean },
): Promise<boolean> {
  const trimmed = (webhookUrl || '').trim();
  if (!trimmed || !isValidHttpsWebhook(trimmed)) return false;
  try {
    await fetch(trimmed, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: options.deleteAll ? 'clearResults' : 'deleteResults',
        ids: options.ids || [],
        keys: options.keys || [],
      }),
    });
    return true;
  } catch {
    return false;
  }
}
