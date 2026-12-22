import type { GeneratedMaterial, QuizData, StudentQuizPayload } from '../types.ts';
import { normalizeBaseUrl } from './quizCodec.ts';
import { getSavedWebhookUrl } from './submissionStore.ts';

export interface SharedMaterialRecord {
  code: string;
  kind: 'worksheet' | 'quiz';
  material: GeneratedMaterial;
  webhookUrl?: string;
  durationMinutes?: number;
  createdAt: string;
}

export interface SaveSharedResult {
  savedLocal: boolean;
  savedServer: boolean;
  savedCloud: boolean;
}

const LOCAL_PREFIX = 'vktech_shared_';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateShortCode(kind: 'worksheet' | 'quiz'): string {
  const prefix = kind === 'worksheet' ? 'PHT' : 'KT';
  const suffixLen = kind === 'worksheet' ? 3 : 4; // e.g. PHT8A2 or KT2X9M (6 chars)
  let suffix = '';
  for (let i = 0; i < suffixLen; i++) {
    suffix += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return `${prefix}${suffix}`;
}

export function buildShortShareUrl(
  kind: 'worksheet' | 'quiz',
  code: string,
  publicAppUrl?: string,
  webhookUrl?: string,
): string {
  const baseUrl = normalizeBaseUrl(publicAppUrl);
  const seg = kind === 'worksheet' ? 'p' : 'k';
  const trimmedHook = (webhookUrl || '').trim();
  const base = `${baseUrl}/#/${seg}/${encodeURIComponent(code)}`;
  if (trimmedHook && trimmedHook.startsWith('https://')) {
    return `${base}?w=${encodeURIComponent(trimmedHook)}`;
  }
  return base;
}

export function buildQuizPayloadFromQuizData(
  quiz: QuizData,
  durationMinutes?: number,
  webhookUrl?: string,
): StudentQuizPayload {
  const trimmedWebhook = (webhookUrl || getSavedWebhookUrl() || '').trim();
  const subjectName = (quiz.subjectName || '').trim();
  return {
    t: quiz.title || 'Bài kiểm tra',
    ...(subjectName ? { s: subjectName } : {}),
    m: Math.max(1, Math.round(Number(durationMinutes || quiz.durationMinutes || 15))),
    ...(trimmedWebhook ? { w: trimmedWebhook } : {}),
    q: (quiz.mcqs || []).map((item) => ({
      c: item.question,
      o: [
        item.options?.[0] ?? '',
        item.options?.[1] ?? '',
        item.options?.[2] ?? '',
        item.options?.[3] ?? '',
      ],
      a:
        Number.isInteger(item.correctIndex) && item.correctIndex >= 0 && item.correctIndex <= 3
          ? item.correctIndex
          : 0,
    })),
    ...(Array.isArray(quiz.exercises) && quiz.exercises.length > 0
      ? {
          ex: quiz.exercises.map((e) => ({
            title: e.title,
            prompt: e.prompt,
            points: Number(e.points || 0),
          })),
        }
      : {}),
  };
}

export function saveSharedMaterialLocal(record: SharedMaterialRecord): boolean {
  try {
    localStorage.setItem(`${LOCAL_PREFIX}${record.code.toUpperCase()}`, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function loadSharedMaterialLocal(code: string): SharedMaterialRecord | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_PREFIX}${code.toUpperCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SharedMaterialRecord;
    if (!parsed || !parsed.material || !parsed.kind) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveSharedMaterial(record: SharedMaterialRecord): Promise<SaveSharedResult> {
  const normalized: SharedMaterialRecord = {
    ...record,
    code: record.code.trim().toUpperCase(),
    webhookUrl: (record.webhookUrl || getSavedWebhookUrl() || '').trim() || undefined,
  };

  // Priority 2: Save locally right away so clicking "Mở link" works immediately
  const savedLocal = saveSharedMaterialLocal(normalized);

  // Bonus: Save to Express backend (/api/shared) when running on full-stack host
  let savedServer = false;
  try {
    const res = await fetch('/api/shared', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(normalized),
    });
    if (res.ok) {
      savedServer = true;
    }
  } catch {
    // Ignore on pure static hosting (Vercel/Netlify)
  }

  // Priority 1: Save to Google Apps Script Webhook (KhoDe tab) if configured
  let savedCloud = false;
  const webhookUrl = (normalized.webhookUrl || '').trim();
  if (webhookUrl && webhookUrl.startsWith('https://')) {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'saveExam',
          code: normalized.code,
          kind: normalized.kind,
          record: normalized,
          createdAt: normalized.createdAt,
        }),
      });
      savedCloud = true;
    } catch {
      savedCloud = false;
    }
  }

  return { savedLocal, savedServer, savedCloud };
}

export async function loadSharedMaterial(
  rawCode: string,
  expectedKind?: 'worksheet' | 'quiz',
  webhookUrl?: string,
): Promise<SharedMaterialRecord | null> {
  const code = (rawCode || '').trim().toUpperCase();
  if (!code) return null;

  const matchesKind = (rec: SharedMaterialRecord | null): rec is SharedMaterialRecord => {
    if (!rec || !rec.material) return false;
    if (expectedKind && rec.kind !== expectedKind) return false;
    return true;
  };

  // 1. Check localStorage (instant hit for lecturer previewing on same device)
  const local = loadSharedMaterialLocal(code);
  if (matchesKind(local)) return local;

  // 2. Check Express backend store (cross-device on hosted full-stack server)
  try {
    const res = await fetch(`/api/shared/${encodeURIComponent(code)}`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const json = (await res.json()) as { record?: SharedMaterialRecord };
      if (matchesKind(json?.record ?? null)) {
        saveSharedMaterialLocal(json.record!);
        return json.record!;
      }
    }
  } catch {
    // Ignore when static hosted
  }

  // 3. Check Google Apps Script Webhook (?action=getExam&code=...)
  const hook = (webhookUrl || '').trim();
  if (hook && hook.startsWith('https://')) {
    try {
      const sep = hook.includes('?') ? '&' : '?';
      const targetUrl = `${hook}${sep}action=getExam&code=${encodeURIComponent(code)}`;
      const res = await fetch(targetUrl, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const text = await res.text();
        const data = JSON.parse(text) as { record?: SharedMaterialRecord } | SharedMaterialRecord;
        const candidate =
          data && typeof data === 'object' && 'record' in data
            ? (data.record as SharedMaterialRecord)
            : (data as SharedMaterialRecord);
        if (matchesKind(candidate ?? null)) {
          saveSharedMaterialLocal(candidate);
          return candidate;
        }
      }
    } catch {
      // Also try server proxy in case browser CORS blocks script.google.com redirect
      try {
        const proxyRes = await fetch('/api/fetch-shared-from-sheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ webhookUrl: hook, code }),
        });
        if (proxyRes.ok) {
          const json = (await proxyRes.json()) as { record?: SharedMaterialRecord };
          if (matchesKind(json?.record ?? null)) {
            saveSharedMaterialLocal(json.record!);
            return json.record!;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  return null;
}
