import type { GeneratedMaterial, HistoryRecord } from '../types.ts';
import { getLocalDateString } from './submissionStore.ts';

export const STORAGE_HISTORY_KEY = 'vktech_history';
const MAX_HISTORY_ITEMS = 100;

export function formatHistoryTimestamp(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${hh}:${mm} ${dd}/${mo}/${yyyy}`;
}

export function loadHistoryFromLocalStorage(): HistoryRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as HistoryRecord[])
      .filter((item) => item && item.id && item.content && (item.content.kind === 'worksheet' || item.content.kind === 'quiz'))
      .sort((a, b) => Date.parse(b.createdIso || '') - Date.parse(a.createdIso || ''));
  } catch {
    return [];
  }
}

export function saveHistoryToLocalStorage(list: HistoryRecord[]): void {
  try {
    localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // If quota is exceeded, trim oldest items and retry once
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(list.slice(0, 30)));
    } catch {
      // ignore
    }
  }
}

export function addHistoryRecord(
  material: GeneratedMaterial,
  shortCode: string,
  durationMinutes?: number,
): HistoryRecord[] {
  const now = new Date();
  const isWorksheet = material.kind === 'worksheet';
  const entry: HistoryRecord = {
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    shortCode: (shortCode || '').trim().toUpperCase(),
    docType: isWorksheet ? 'Phiếu học tập' : 'Bài kiểm tra',
    subjectName: (material.subjectName || 'Môn học chưa đặt tên').trim(),
    title: (isWorksheet ? material.lessonTitle : material.title || 'Học liệu').trim(),
    createdAt: formatHistoryTimestamp(now),
    createdIso: now.toISOString(),
    createdDate: getLocalDateString(now),
    durationMinutes: Math.max(
      1,
      Math.round(Number(durationMinutes || material.durationMinutes || 15)),
    ),
    content: material,
  };

  const existing = loadHistoryFromLocalStorage().filter(
    (item) => !(entry.shortCode && item.shortCode === entry.shortCode),
  );
  const next = [entry, ...existing].slice(0, MAX_HISTORY_ITEMS);
  saveHistoryToLocalStorage(next);
  return next;
}

export function updateHistoryRecordContent(
  shortCode: string,
  material: GeneratedMaterial,
): HistoryRecord[] {
  const normalizedCode = (shortCode || '').trim().toUpperCase();
  if (!normalizedCode) return loadHistoryFromLocalStorage();
  const existing = loadHistoryFromLocalStorage();
  const idx = existing.findIndex((item) => item.shortCode === normalizedCode);
  if (idx === -1) return existing;
  const isWorksheet = material.kind === 'worksheet';
  const next = [...existing];
  next[idx] = {
    ...next[idx],
    subjectName: (material.subjectName || next[idx].subjectName).trim(),
    title: (isWorksheet ? material.lessonTitle : material.title || next[idx].title).trim(),
    durationMinutes: Math.max(1, Math.round(Number(material.durationMinutes || next[idx].durationMinutes))),
    content: material,
  };
  saveHistoryToLocalStorage(next);
  return next;
}

export function deleteHistoryRecord(id: string): HistoryRecord[] {
  const next = loadHistoryFromLocalStorage().filter((item) => item.id !== id);
  saveHistoryToLocalStorage(next);
  return next;
}

export function clearAllHistory(): void {
  try {
    localStorage.removeItem(STORAGE_HISTORY_KEY);
  } catch {
    // ignore
  }
}
