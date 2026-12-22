import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import type { DocTypeLabel, StudentSubmission } from '../types.ts';
import { formatVietnameseDuration, safeFilename } from './quizCodec.ts';
import { getLocalDateString, inferDocType } from './submissionStore.ts';

export function exportGradesXlsx(submissions: StudentSubmission[], label = 'BangDiem_Lop'): void {
  const rows = submissions.map((s, idx) => ({
    STT: idx + 1,
    'Mã SV': s.studentId,
    'Họ và tên': s.fullName,
    Lớp: s.className,
    'Loại tài liệu': inferDocType(s),
    'Môn học': s.subjectName || '—',
    'Bài kiểm tra': s.quizTitle,
    'Ngày kiểm tra': s.examDate || getLocalDateString(s.submittedAt),
    'Số câu đúng': `${s.correctCount}/${s.totalMcq}`,
    'Điểm (thang 10)': Number(s.score.toFixed(2)),
    'Kết quả': s.score >= 5 ? 'Đạt' : 'Chưa đạt',
    'Thời gian làm': formatVietnameseDuration(s.timeSpentSeconds),
    'Số lần rời tab': s.tabLeaves,
    'Thời điểm nộp': formatSubmittedAt(s.submittedAt),
  }));

  const count = submissions.length;
  const avg = count ? submissions.reduce((a, b) => a + b.score, 0) / count : 0;
  const max = count ? Math.max(...submissions.map((s) => s.score)) : 0;
  const min = count ? Math.min(...submissions.map((s) => s.score)) : 0;
  const passed = submissions.filter((s) => s.score >= 5).length;
  const passRate = count ? (passed / count) * 100 : 0;

  const summaryRows = [
    { 'Chỉ số': 'Tổng số bài đã nộp', 'Giá trị': count },
    { 'Chỉ số': 'Điểm trung bình (thang 10)', 'Giá trị': Number(avg.toFixed(2)) },
    { 'Chỉ số': 'Điểm cao nhất', 'Giá trị': Number(max.toFixed(2)) },
    { 'Chỉ số': 'Điểm thấp nhất', 'Giá trị': Number(min.toFixed(2)) },
    { 'Chỉ số': 'Số sinh viên đạt (>= 5.0)', 'Giá trị': passed },
    { 'Chỉ số': 'Tỷ lệ đạt (%)', 'Giá trị': Number(passRate.toFixed(1)) },
  ];

  const wb = XLSX.utils.book_new();
  const wsGrades = XLSX.utils.json_to_sheet(rows);
  wsGrades['!cols'] = [
    { wch: 6 },
    { wch: 14 },
    { wch: 24 },
    { wch: 12 },
    { wch: 16 },
    { wch: 24 },
    { wch: 28 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
    { wch: 15 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsGrades, 'Bảng điểm');

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 30 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Thống kê');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  saveAs(blob, `${safeFilename(label)}.xlsx`);
}

export function exportGradesCsvUtf8Bom(submissions: StudentSubmission[], label = 'BangDiem_Lop'): void {
  const header = [
    'STT',
    'Mã SV',
    'Họ và tên',
    'Lớp',
    'Loại tài liệu',
    'Môn học',
    'Bài kiểm tra',
    'Ngày kiểm tra',
    'Số câu đúng',
    'Điểm (thang 10)',
    'Thời gian làm',
    'Số lần rời tab',
    'Thời điểm nộp',
  ];
  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    header.map(escapeCsv).join(','),
    ...submissions.map((s, idx) =>
      [
        idx + 1,
        s.studentId,
        s.fullName,
        s.className,
        inferDocType(s),
        s.subjectName || '',
        s.quizTitle,
        s.examDate || getLocalDateString(s.submittedAt),
        `${s.correctCount}/${s.totalMcq}`,
        s.score.toFixed(2),
        formatVietnameseDuration(s.timeSpentSeconds),
        s.tabLeaves,
        formatSubmittedAt(s.submittedAt),
      ]
        .map(escapeCsv)
        .join(','),
    ),
  ];

  // UTF-8 BOM prevents Vietnamese font corruption in Excel
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  saveAs(blob, `${safeFilename(label)}.csv`);
}

export function formatSubmittedAt(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function normalizeIncomingRow(
  raw: Record<string, unknown>,
  source: 'webhook' | 'import' | 'local',
): StudentSubmission | null {
  const get = (...keys: string[]): unknown => {
    for (const k of keys) {
      if (raw[k] !== undefined && raw[k] !== null && raw[k] !== '') return raw[k];
    }
    // Case-insensitive search
    const lowerMap = new Map(Object.entries(raw).map(([k, v]) => [k.toLowerCase().trim(), v]));
    for (const k of keys) {
      const val = lowerMap.get(k.toLowerCase().trim());
      if (val !== undefined && val !== null && val !== '') return val;
    }
    return undefined;
  };

  const fullName = String(
    get('studentName', 'fullName', 'hoTen', 'Họ và tên', 'name', 'Họ tên') ?? '',
  ).trim();
  const studentId = String(get('studentId', 'maSV', 'Mã SV', 'mssv') ?? '').trim();
  if (!fullName && !studentId) return null;

  const className = String(get('className', 'lop', 'Lớp', 'class') ?? '').trim() || '—';
  const subjectName = String(
    get('subjectName', 'monHoc', 'Môn học', 'Môn học / Mô-đun', 'subject') ?? '',
  ).trim();
  const quizTitle = String(
    get('examTitle', 'quizTitle', 'baiKiemTra', 'Bài kiểm tra', 'title') ?? 'Bài kiểm tra',
  ).trim();

  let correctCount = Number(get('correctCount', 'soCauDung', 'correct') ?? 0);
  let totalMcq = Number(get('totalQuestions', 'totalMcq', 'tongSoCau', 'Tổng câu', 'total') ?? 0);
  const ratioStr = get('Số câu đúng');
  if (typeof ratioStr === 'string' && ratioStr.includes('/')) {
    const [a, b] = ratioStr.split('/').map((n) => Number(n.trim()));
    if (Number.isFinite(a)) correctCount = a;
    if (Number.isFinite(b)) totalMcq = b;
  }

  const rawScore = Number(get('score', 'diem', 'Điểm (thang 10)', 'Điểm') ?? 0);
  const score = Number.isFinite(rawScore)
    ? Number(Math.max(0, Math.min(10, rawScore)).toFixed(2))
    : 0;
  const timeSpentSeconds =
    Number(get('durationSeconds', 'timeSpentSeconds', 'thoiGianGiay', 'Thời gian (giây)') ?? 0) ||
    0;
  const tabLeaves =
    Number(get('tabSwitchCount', 'tabLeaves', 'soLanRoiTab', 'Số lần rời tab') ?? 0) || 0;
  const submittedAt = String(
    get('submittedAt', 'thoiDiemNop', 'Thời điểm nộp', 'timestamp') ?? new Date().toISOString(),
  );
  const rawExamDate = String(get('examDate', 'ngayKiemTra', 'Ngày kiểm tra') ?? '').trim();
  const examDate = /^\d{4}-\d{2}-\d{2}$/.test(rawExamDate)
    ? rawExamDate
    : getLocalDateString(submittedAt);

  const rawDocType = String(get('docType', 'loaiTaiLieu', 'Loại tài liệu') ?? '').trim();
  const docType: DocTypeLabel =
    rawDocType === 'Phiếu học tập' || rawDocType.toLowerCase().includes('phiếu')
      ? 'Phiếu học tập'
      : inferDocType({ docType: undefined, quizTitle });

  const rawId = String(get('id', 'ID bài nộp', 'submissionId') ?? '').trim();
  const prefix = source === 'webhook' ? 'wh' : source === 'import' ? 'imp' : 'loc';

  return {
    id: rawId || `${prefix}-${studentId || 'sv'}-${submittedAt}-${Math.random().toString(36).slice(2, 7)}`,
    studentId: studentId || '—',
    fullName: fullName || 'Sinh viên',
    className,
    ...(subjectName ? { subjectName } : {}),
    quizTitle,
    docType,
    correctCount: Number.isFinite(correctCount) ? correctCount : 0,
    totalMcq: Number.isFinite(totalMcq) ? totalMcq : 0,
    score,
    timeSpentSeconds,
    tabLeaves,
    submittedAt,
    examDate,
    source,
  };
}

export async function parseImportedGradesFile(file: File): Promise<StudentSubmission[]> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext === 'json') {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr
      .map((item) => normalizeIncomingRow(item as Record<string, unknown>, 'import'))
      .filter((x): x is StudentSubmission => x !== null);
  }

  // CSV or XLSX
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
  return rows
    .map((r) => normalizeIncomingRow(r, 'import'))
    .filter((x): x is StudentSubmission => x !== null);
}
