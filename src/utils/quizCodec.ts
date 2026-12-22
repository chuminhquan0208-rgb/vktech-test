import LZString from 'lz-string';
import type { CompactMcqItem, DistributionSettings, QuizData, StudentQuizPayload } from '../types.ts';
import { getSavedWebhookUrl } from './submissionStore.ts';

function compactText(raw: string): string {
  return (raw || '').replace(/\s+/g, ' ').trim();
}

export function normalizeBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl || '').trim().split('#')[0].split('?')[0].trim();
  if (!candidate) {
    return window.location.href.split('#')[0].replace(/\/+$/, '');
  }
  const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
  return withProtocol.replace(/\/+$/, '');
}

export function isPreviewHost(url: string): boolean {
  const lower = (url || '').toLowerCase();
  return (
    lower.includes('ai.studio') ||
    lower.includes('googleusercontent.com') ||
    lower.includes('webcontainer') ||
    lower.includes('ais-dev-') ||
    lower.includes('ais-pre-')
  );
}

export function buildStudentPayload(quiz: QuizData, settings: DistributionSettings): StudentQuizPayload {
  const trimmedWebhook = (settings.webhookUrl || getSavedWebhookUrl() || '').trim();
  const subjectName = compactText(quiz.subjectName || '');
  const payload: StudentQuizPayload = {
    t: compactText(quiz.title) || 'Bài kiểm tra',
    ...(subjectName ? { s: subjectName } : {}),
    m: Math.max(1, Math.round(Number(settings.durationMinutes || quiz.durationMinutes || 15))),
    q: quiz.mcqs.map((item) => ({
      c: compactText(item.question),
      o: [
        compactText(item.options[0] || ''),
        compactText(item.options[1] || ''),
        compactText(item.options[2] || ''),
        compactText(item.options[3] || ''),
      ],
      a:
        Number.isInteger(item.correctIndex) && item.correctIndex >= 0 && item.correctIndex <= 3
          ? item.correctIndex
          : 0,
    })),
  };

  if (trimmedWebhook) {
    payload.w = trimmedWebhook;
  }

  return payload;
}

export function encodeQuizPayload(payload: StudentQuizPayload): string {
  const json = JSON.stringify(payload);
  return LZString.compressToEncodedURIComponent(json);
}

export function decodeQuizPayload(encoded: string): StudentQuizPayload | null {
  try {
    const cleaned = (encoded || '').trim();
    if (!cleaned) return null;

    const decompressed = LZString.decompressFromEncodedURIComponent(cleaned);
    if (!decompressed) return null;

    const raw = JSON.parse(decompressed) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return null;

    const title = typeof raw.t === 'string' && raw.t.trim() ? raw.t.trim() : 'Bài kiểm tra trắc nghiệm';
    const subjectName = typeof raw.s === 'string' && raw.s.trim() ? compactText(raw.s) : undefined;
    const rawMinutes = typeof raw.m === 'number' ? raw.m : typeof raw.d === 'number' ? raw.d : 15;
    const minutes = Number.isFinite(rawMinutes) && rawMinutes > 0 ? Math.round(rawMinutes) : 15;
    const webhook = typeof raw.w === 'string' && raw.w.trim() ? raw.w.trim() : undefined;

    if (!Array.isArray(raw.q) || raw.q.length === 0) return null;

    const questions: CompactMcqItem[] = [];
    for (const item of raw.q) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as { c?: unknown; o?: unknown; a?: unknown };
        if (typeof obj.c !== 'string' || !Array.isArray(obj.o) || obj.o.length < 4) continue;
        const ans = Number(obj.a);
        questions.push({
          c: compactText(obj.c),
          o: [
            compactText(String(obj.o[0] ?? '')),
            compactText(String(obj.o[1] ?? '')),
            compactText(String(obj.o[2] ?? '')),
            compactText(String(obj.o[3] ?? '')),
          ],
          a: Number.isInteger(ans) && ans >= 0 && ans <= 3 ? ans : 0,
        });
      } else if (Array.isArray(item) && item.length >= 3 && Array.isArray(item[1])) {
        const opts = item[1] as unknown[];
        const ans = Number(item[2]);
        questions.push({
          c: compactText(String(item[0] ?? '')),
          o: [
            compactText(String(opts[0] ?? '')),
            compactText(String(opts[1] ?? '')),
            compactText(String(opts[2] ?? '')),
            compactText(String(opts[3] ?? '')),
          ],
          a: Number.isInteger(ans) && ans >= 0 && ans <= 3 ? ans : 0,
        });
      }
    }

    if (questions.length === 0) return null;

    const exercises = Array.isArray(raw.ex)
      ? raw.ex
          .filter((item): item is { title?: unknown; prompt?: unknown; points?: unknown } => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            title: compactText(String(item.title ?? '')),
            prompt: compactText(String(item.prompt ?? '')),
            points: Number(item.points || 0),
          }))
      : undefined;

    return {
      t: title,
      ...(subjectName ? { s: subjectName } : {}),
      m: minutes,
      ...(webhook ? { w: webhook } : {}),
      q: questions,
      ...(exercises && exercises.length > 0 ? { ex: exercises } : {}),
    };
  } catch {
    return null;
  }
}

export function buildQuizShareUrl(
  quiz: QuizData,
  settings: DistributionSettings,
  mode: 'mobile' | 'desktop',
): string {
  const payload = buildStudentPayload(quiz, settings);
  const encoded = encodeQuizPayload(payload);
  const baseUrl = normalizeBaseUrl(settings.publicAppUrl);
  const shortMode = mode === 'mobile' ? '1' : '2';
  return `${baseUrl}#/q?m=${shortMode}&d=${encoded}`;
}

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatVietnameseDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} giây`;
  return `${mins} phút ${String(secs).padStart(2, '0')} giây`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function safeFilename(raw: string): string {
  return (
    (raw || 'tai-lieu')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'VKTECH_QuizLab'
  );
}

/**
 * Download a QR PNG cleanly via fetch -> blob -> createObjectURL
 * so both data URLs and external URLs (e.g. api.qrserver.com) download directly
 * without opening a new browser tab.
 */
export async function downloadQrImagePng(srcUrl: string, filename: string): Promise<void> {
  const cleanName = filename.toLowerCase().endsWith('.png') ? filename : `${filename}.png`;
  const res = await fetch(srcUrl);
  if (!res.ok) {
    throw new Error(`Không thể tải ảnh mã QR (mã ${res.status}).`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = cleanName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}
