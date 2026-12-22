import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Simple FIFO queue + smart model fallback (avoids 60s hangs on Free Tier 429 daily limits)
let geminiQueue: Promise<unknown> = Promise.resolve();
const modelCooldownUntil = new Map<string, number>();

function isDailyQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: string }).message ?? '').toLowerCase();
  return msg.includes('per day') || msg.includes('daily') || msg.includes('limit: 20 requests');
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: number | string; message?: string };
  const status = Number(e.status ?? e.code ?? 0);
  const msg = String(e.message ?? '').toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    status === 504 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('temporarily unavailable')
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryDelayMs(err: unknown): number {
  const msg = String((err as { message?: string })?.message ?? '');
  const match = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const hours = Number(match[1] || 0);
    const mins = Number(match[2] || 0);
    const secs = Number(match[3] || 0);
    const totalMs = (hours * 3600 + mins * 60 + secs) * 1000;
    if (totalMs > 0) {
      return Math.min(totalMs, 24 * 60 * 60 * 1000);
    }
  }
  return 30 * 60 * 1000;
}

// Prefer gemini-3.5-flash-lite first (higher Free Tier quota & reliable JSON output);
// fall back to gemini-helium when available.
const MODEL_CANDIDATES = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;

async function runQueuedGemini<T>(task: (model: (typeof MODEL_CANDIDATES)[number]) => Promise<T>): Promise<T> {
  const executeWithFallback = async (): Promise<T> => {
    const now = Date.now();
    const activeModels = MODEL_CANDIDATES.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
    const order = activeModels.length > 0 ? activeModels : [...MODEL_CANDIDATES];
    let lastError: unknown;

    for (const model of order) {
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return await task(model);
        } catch (err) {
          lastError = err;

          if (isDailyQuotaError(err)) {
            const cooldownMs = parseRetryDelayMs(err);
            modelCooldownUntil.set(model, Date.now() + cooldownMs);
            console.warn(
              `[VKTECH-QuizLab] ${model} hit daily quota — cooling down for ${Math.round(cooldownMs / 60000)}m and switching to next model.`,
            );
            break;
          }

          console.error(`[VKTECH-QuizLab] Model ${model} attempt ${attempt} failed:`, err);

          if (!isRetryableError(err)) {
            // Non-retryable (e.g., invalid schema or key) -> fail fast unless fallback model exists
            break;
          }

          if (attempt < maxAttempts) {
            await sleep(1200 + Math.floor(Math.random() * 400));
          }
        }
      }
    }
    throw lastError;
  };

  const resultPromise = geminiQueue.then(executeWithFallback, executeWithFallback);
  geminiQueue = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}

function normalizeBloomTag(raw: string | undefined): string {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('remember') || v.includes('nhận biết') || v.includes('biết')) return 'Nhận biết';
  if (v.includes('understand') || v.includes('thông hiểu') || v.includes('hiểu')) return 'Thông hiểu';
  if (v.includes('apply') || v.includes('vận dụng')) return 'Vận dụng';
  if (v.includes('analyz') || v.includes('phân tích') || v.includes('evaluat') || v.includes('tổng hợp')) return 'Phân tích';
  return raw?.trim() || 'Thông hiểu';
}

// Punctuation consistency normalizer: ensure sentences/items end with "." or "?"
function ensureEndingPunctuation(text: string): string {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return '';
  const last = trimmed[trimmed.length - 1];
  if (last === '.' || last === '?' || last === '!' || last === ':') {
    return trimmed;
  }
  return `${trimmed}.`;
}

// In-memory extracted context cache (avoid re-uploading PDFs/DOCX on generation step)
interface StoredDocumentBlock {
  role: 'plan' | 'syllabus';
  name: string;
  textContent?: string;
  pdfBase64?: string;
}

interface ContextEntry {
  id: string;
  createdAt: number;
  docs: StoredDocumentBlock[];
}

const contextStore = new Map<string, ContextEntry>();
const MAX_CONTEXTS = 15;
const CONTEXT_TTL_MS = 3 * 60 * 60 * 1000;

function pruneContexts() {
  const now = Date.now();
  for (const [key, val] of contextStore.entries()) {
    if (now - val.createdAt > CONTEXT_TTL_MS) {
      contextStore.delete(key);
    }
  }
  if (contextStore.size > MAX_CONTEXTS) {
    const sorted = Array.from(contextStore.values()).sort((a, b) => a.createdAt - b.createdAt);
    while (contextStore.size > MAX_CONTEXTS && sorted.length > 0) {
      const oldest = sorted.shift();
      if (oldest) contextStore.delete(oldest.id);
    }
  }
}

// Multer setup (memory storage, 20MB per file, up to 12 syllabus files)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 15 },
});

function fixUtf8Filename(name: string): string {
  try {
    // Already contains non-latin1 Unicode characters (already decoded UTF-8)
    if (/[\u0100-\uFFFF]/.test(name)) return name;
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (decoded.includes('\uFFFD')) return name;
    return decoded;
  } catch {
    return name;
  }
}

function cleanExcelSheetCsv(rawCsv: string): string {
  return rawCsv
    .split(/\r?\n/)
    .map((line) => line.replace(/,+$/, '').trim())
    .filter((line) => line.length > 0 && /[^,\s"]/.test(line))
    .join('\n');
}

async function extractFileContent(file: Express.Multer.File, role: 'plan' | 'syllabus'): Promise<StoredDocumentBlock> {
  const name = fixUtf8Filename(file.originalname || 'tai-lieu');
  const ext = path.extname(name).toLowerCase();

  if (!file.buffer || file.buffer.length === 0) {
    throw new Error(`Tệp "${name}" bị rỗng (0 byte). Vui lòng kiểm tra và tải lại.`);
  }

  if (ext === '.doc') {
    throw new Error(
      `Tệp "${name}" đang ở định dạng Word cũ (.doc). Vui lòng mở bằng Microsoft Word rồi lưu lại dạng .docx hoặc .pdf trước khi tải lên.`,
    );
  }

  if (ext === '.pdf' || file.mimetype === 'application/pdf') {
    return {
      role,
      name,
      pdfBase64: file.buffer.toString('base64'),
    };
  }

  if (ext === '.docx' || file.mimetype.includes('wordprocessingml')) {
    try {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      const text = (result.value || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      return {
        role,
        name,
        textContent: text.slice(0, 65000),
      };
    } catch (err) {
      console.error(`[VKTECH-QuizLab] mammoth failed on ${name}:`, err);
      throw new Error(
        `Không đọc được nội dung file Word "${name}". Hãy đảm bảo file đúng định dạng .docx (không đặt mật khẩu) hoặc xuất sang .pdf.`,
      );
    }
  }

  if (
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.csv' ||
    file.mimetype.includes('spreadsheet') ||
    file.mimetype.includes('excel')
  ) {
    try {
      const workbook = XLSX.read(file.buffer, { type: 'buffer' });
      const parts: string[] = [];
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;
        const rawCsv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
        const cleaned = cleanExcelSheetCsv(rawCsv);
        if (cleaned) {
          parts.push(`--- Sheet: ${sheetName} ---\n${cleaned}`);
        }
      }
      return {
        role,
        name,
        textContent: parts.join('\n\n').slice(0, 65000),
      };
    } catch (err) {
      console.error(`[VKTECH-QuizLab] XLSX failed on ${name}:`, err);
      throw new Error(
        `Không đọc được file bảng tính "${name}". Hãy kiểm tra file .xlsx/.xls không bị lỗi hoặc xuất sang .pdf.`,
      );
    }
  }

  // Fallback for plain text / markdown
  const text = file.buffer.toString('utf8').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return {
    role,
    name,
    textContent: text.slice(0, 65000),
  };
}

type InputBlock =
  | { type: 'text'; text: string }
  | { type: 'document'; mime_type: 'application/pdf'; data: string };

function buildDocumentInputBlocks(docs: StoredDocumentBlock[], promptText: string): InputBlock[] {
  const blocks: InputBlock[] = [];
  const planDocs = docs.filter((d) => d.role === 'plan');
  const syllabusDocs = docs.filter((d) => d.role === 'syllabus');

  if (planDocs.length > 0) {
    blocks.push({ type: 'text', text: '=== TÀI LIỆU: KẾ HOẠCH GIẢNG DẠY ===' });
    for (const doc of planDocs) {
      if (doc.pdfBase64) {
        blocks.push({ type: 'text', text: `[File PDF Kế hoạch giảng dạy: ${doc.name}]` });
        blocks.push({ type: 'document', mime_type: 'application/pdf', data: doc.pdfBase64 });
      } else if (doc.textContent) {
        blocks.push({ type: 'text', text: `[File Kế hoạch giảng dạy: ${doc.name}]\n${doc.textContent}` });
      }
    }
  }

  if (syllabusDocs.length > 0) {
    blocks.push({ type: 'text', text: '=== TÀI LIỆU: ĐỀ CƯƠNG / GIÁO TRÌNH ===' });
    for (const doc of syllabusDocs) {
      if (doc.pdfBase64) {
        blocks.push({ type: 'text', text: `[File PDF Đề cương/Giáo trình: ${doc.name}]` });
        blocks.push({ type: 'document', mime_type: 'application/pdf', data: doc.pdfBase64 });
      } else if (doc.textContent) {
        blocks.push({ type: 'text', text: `[File Đề cương/Giáo trình: ${doc.name}]\n${doc.textContent}` });
      }
    }
  }

  blocks.push({ type: 'text', text: promptText });
  return blocks;
}

function formatApiError(err: unknown): { status: number; message: string } {
  if (!err || typeof err !== 'object') {
    return { status: 500, message: 'Không thể kết nối dịch vụ AI. Vui lòng thử lại.' };
  }
  const e = err as { status?: number; code?: number; message?: string };
  const msg = String(e.message ?? '');
  const lower = msg.toLowerCase();
  if (lower.includes('api_key') || lower.includes('permission_denied') || e.status === 401 || e.status === 403) {
    return {
      status: 403,
      message: 'Khóa GEMINI_API_KEY chưa hợp lệ hoặc thiếu quyền truy cập. Vui lòng kiểm tra trong mục Settings > Secrets.',
    };
  }
  if (isDailyQuotaError(err)) {
    return {
      status: 429,
      message:
        'Hạn mức lượt gọi miễn phí trong ngày của API key tạm hết trên cả mô hình chính và dự phòng. Vui lòng thử lại sau hoặc nâng cấp gói API tại AI Studio.',
    };
  }
  if (isRetryableError(err)) {
    return {
      status: 429,
      message: 'Hệ thống AI đang quá tải (429). Đã tự động thử lại nhưng chưa thành công, vui lòng chờ vài giây rồi thử lại.',
    };
  }
  return {
    status: 500,
    message: msg || 'Đã xảy ra lỗi khi xử lý yêu cầu với AI.',
  };
}

function safeParseJson<T>(raw: string | undefined): T {
  const original = (raw ?? '').trim();
  if (!original) {
    throw new Error('AI trả về phản hồi trống. Vui lòng thử lại.');
  }

  const cleaned = original
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Fallback: extract outermost JSON object or array block if surrounded by prose
    const firstObj = cleaned.indexOf('{');
    const lastObj = cleaned.lastIndexOf('}');
    if (firstObj !== -1 && lastObj > firstObj) {
      try {
        return JSON.parse(cleaned.slice(firstObj, lastObj + 1)) as T;
      } catch {
        // continue to error below
      }
    }
    const firstArr = cleaned.indexOf('[');
    const lastArr = cleaned.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      try {
        return JSON.parse(cleaned.slice(firstArr, lastArr + 1)) as T;
      } catch {
        // continue to error below
      }
    }
    console.error('[VKTECH-QuizLab] Invalid JSON from AI (first 500 chars):', original.slice(0, 500));
    throw new Error('Dữ liệu AI trả về chưa đúng định dạng JSON. Vui lòng nhấn "Thử lại".');
  }
}

const app = express();
app.use(express.json({ limit: '5mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

// 1. Analyze uploaded documents -> extract Chapters & Lessons in exact original order
app.post(
  '/api/analyze-documents',
  upload.fields([
    { name: 'teachingPlan', maxCount: 1 },
    { name: 'syllabusFiles', maxCount: 12 },
  ]),
  async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(400).json({
          error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng kiểm tra mục Settings > Secrets.',
        });
        return;
      }

      const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
      const planFiles = files?.teachingPlan ?? [];
      const syllabusFiles = files?.syllabusFiles ?? [];

      if (planFiles.length === 0 && syllabusFiles.length === 0) {
        res.status(400).json({ error: 'Vui lòng tải lên ít nhất một file Kế hoạch giảng dạy hoặc Đề cương/Giáo trình.' });
        return;
      }

      const extractedDocs: StoredDocumentBlock[] = [];
      for (const f of planFiles) {
        extractedDocs.push(await extractFileContent(f, 'plan'));
      }
      for (const f of syllabusFiles) {
        extractedDocs.push(await extractFileContent(f, 'syllabus'));
      }

      const hasReadableContent = extractedDocs.some(
        (d) => Boolean(d.pdfBase64) || Boolean(d.textContent && d.textContent.trim().length > 0),
      );
      if (!hasReadableContent) {
        res.status(400).json({
          error:
            'Không tìm thấy văn bản đọc được trong các tệp đã tải (có thể file Word/Excel chỉ chứa ảnh scan). Hãy lưu thành .pdf hoặc kiểm tra lại nội dung tệp.',
        });
        return;
      }

      const sourceContextId = crypto.randomUUID();
      pruneContexts();
      contextStore.set(sourceContextId, {
        id: sourceContextId,
        createdAt: Date.now(),
        docs: extractedDocs,
      });

      const hasTeachingPlan = planFiles.length > 0;

      const prompt = `Hãy phân tích toàn bộ tài liệu Kế hoạch giảng dạy và Đề cương/Giáo trình được đính kèm.
YÊU CẦU NGHIÊM NGẶT:
1. Trích xuất danh sách Chương và Bài học theo ĐÚNG THỨ TỰ gốc xuất hiện trong đề cương/kế hoạch giảng dạy (tuyệt đối không đảo thứ tự, không bỏ sót, không gộp bài).
2. GIỮ NGUYÊN VĂN tên Chương và tên Bài học từ tài liệu gốc (bao gồm số thứ tự như "Chương 1: ...", "Bài 1: ..." nếu có trong tài liệu).
3. Nếu tài liệu không chia Chương rõ ràng mà chỉ liệt kê danh sách Bài học, hãy gom tất cả vào một chương duy nhất với tiêu đề "Chương 1: Nội dung học phần".
4. Với mỗi Bài học, CHỈ trích xuất đúng 3 thông tin:
   - title: Tên bài học nguyên văn.
   - objectives: Mảng các mục tiêu bài học (ngắn gọn, rõ ràng, mỗi ý kết thúc bằng dấu chấm).
   - topics: Mảng danh sách các đề mục kiến thức / nội dung chính (theo đúng thứ tự trong đề cương, không thêm ghi chú thừa).
5. Không đưa vào thời lượng tiết, phương pháp dạy học, tên giáo viên hay thông tin hành chính thừa trong từng bài học.
6. ${
        hasTeachingPlan
          ? 'Riêng từ mục "=== TÀI LIỆU: KẾ HOẠCH GIẢNG DẠY ===", hãy trích xuất 3 trường hành chính vào đối tượng adminInfo ở cấp gốc (KHÔNG bịa nếu không có trong file Kế hoạch giảng dạy, để chuỗi rỗng "" nếu không tìm thấy):'
          : 'Không có file Kế hoạch giảng dạy riêng, hãy để chuỗi rỗng "" cho các trường trong adminInfo (trừ khi ghi rõ ở phần đầu tài liệu):'
      }
   - schoolName: Tên trường ở phần tiêu đề đầu trang (giữ nguyên viết hoa/thường tự nhiên, bỏ chữ thừa như "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM" hay "UBND TỈNH...").
   - teacherName: Họ và tên giảng viên giảng dạy (tìm các nhãn như "Giảng viên", "Giáo viên", "GV", "Người giảng dạy"; chỉ lấy họ tên người, bỏ học vị hoặc nhãn đi kèm).
   - className: Tên lớp áp dụng (tìm các nhãn như "Lớp", "Lớp học", "Lớp áp dụng", "Khóa/Lớp"; nếu có nhiều lớp nối bằng dấu phẩy).
7. Trả về JSON đúng schema quy định.`;

      const schema = {
        type: 'object',
        properties: {
          subjectName: {
            type: 'string',
            description: 'Tên môn học / mô-đun trích xuất từ tài liệu.',
          },
          adminInfo: {
            type: 'object',
            properties: {
              schoolName: {
                type: 'string',
                description: 'Tên trường trích xuất từ file Kế hoạch giảng dạy (để "" nếu không có).',
              },
              teacherName: {
                type: 'string',
                description: 'Họ và tên giảng viên trích xuất từ file Kế hoạch giảng dạy (để "" nếu không có).',
              },
              className: {
                type: 'string',
                description: 'Tên lớp áp dụng trích xuất từ file Kế hoạch giảng dạy (để "" nếu không có).',
              },
            },
            required: ['schoolName', 'teacherName', 'className'],
          },
          chapters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: {
                  type: 'string',
                  description: 'Tên chương nguyên văn theo đúng thứ tự trong tài liệu.',
                },
                lessons: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: {
                        type: 'string',
                        description: 'Tên bài học nguyên văn.',
                      },
                      objectives: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Danh sách mục tiêu học tập của bài học.',
                      },
                      topics: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Danh sách đề mục kiến thức của bài học theo đúng thứ tự gốc.',
                      },
                    },
                    required: ['title', 'objectives', 'topics'],
                  },
                },
              },
              required: ['title', 'lessons'],
            },
          },
        },
        required: ['subjectName', 'adminInfo', 'chapters'],
      };

      const inputBlocks = buildDocumentInputBlocks(extractedDocs, prompt);

      const rawOutput = await runQueuedGemini(async (model) => {
        const interaction = await ai.interactions.create({
          model,
          system_instruction:
            'Bạn là chuyên gia phân tích chương trình đào tạo Cao đẳng và Trung cấp nghề Việt Nam. Luôn trích xuất chính xác, trung thực, giữ nguyên văn tên chương và bài học theo đúng thứ tự tài liệu gốc. Trả về JSON thuần đúng cấu trúc yêu cầu.',
          input: inputBlocks,
          generation_config: {
            thinking_level: 'low',
            max_output_tokens: 8192,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
          store: false,
        });
        return interaction.output_text;
      });

      const parsed = safeParseJson<{
        subjectName: string;
        adminInfo?: {
          schoolName?: string;
          teacherName?: string;
          className?: string;
        };
        chapters: Array<{
          title: string;
          lessons: Array<{ title: string; objectives: string[]; topics: string[] }>;
        }>;
      }>(rawOutput);

      const normalizedChapters = (Array.isArray(parsed.chapters) ? parsed.chapters : [])
        .map((ch, cIdx) => {
          const lessons = (Array.isArray(ch?.lessons) ? ch.lessons : [])
            .map((ls, lIdx) => ({
              id: `ch-${cIdx + 1}-ls-${lIdx + 1}`,
              title: String(ls?.title || `Bài ${lIdx + 1}`).replace(/\s+/g, ' ').trim(),
              objectives: (Array.isArray(ls?.objectives) ? ls.objectives : [])
                .map((o) => ensureEndingPunctuation(String(o ?? '')))
                .filter(Boolean),
              topics: (Array.isArray(ls?.topics) ? ls.topics : [])
                .map((t) => ensureEndingPunctuation(String(t ?? '')))
                .filter(Boolean),
            }))
            .filter((ls) => ls.title.length > 0);
          return {
            id: `ch-${cIdx + 1}`,
            title: String(ch?.title || `Chương ${cIdx + 1}`).replace(/\s+/g, ' ').trim(),
            lessons,
          };
        })
        .filter((ch) => ch.lessons.length > 0);

      if (normalizedChapters.length === 0) {
        res.status(422).json({
          error:
            'Chưa trích xuất được danh sách Chương/Bài học từ tài liệu đã tải. Vui lòng kiểm tra file Kế hoạch giảng dạy hoặc Đề cương có rõ tên Chương/Bài học hay không rồi thử lại.',
        });
        return;
      }

      const rawAdmin = parsed.adminInfo || {};
      const cleanAdminField = (val: unknown) =>
        typeof val === 'string' ? val.replace(/\s+/g, ' ').trim() : '';
      const adminInfo = {
        schoolName: cleanAdminField(rawAdmin.schoolName),
        teacherName: cleanAdminField(rawAdmin.teacherName),
        className: cleanAdminField(rawAdmin.className),
      };

      res.json({
        subjectName: String(parsed.subjectName || 'Môn học / Mô-đun chuyên ngành').replace(/\s+/g, ' ').trim(),
        chapters: normalizedChapters,
        sourceContextId,
        adminInfo,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (
        message.startsWith('Tệp ') ||
        message.startsWith('Không đọc được ') ||
        message.includes('định dạng Word cũ')
      ) {
        res.status(400).json({ error: message });
        return;
      }
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

// 2. Generate Worksheet or Quiz strictly grounded in uploaded docs + extracted lessons
interface GenerateRequestBody {
  sourceContextId?: string;
  subjectName: string;
  scopeType: 'lesson' | 'chapter';
  scopeTitle: string;
  targetLessons: Array<{ title: string; objectives: string[]; topics: string[] }>;
  config: {
    materialType: 'worksheet' | 'quiz';
    durationMinutes: number;
    bloomLevel: 'easy' | 'medium' | 'hard' | 'synthesis';
    quizFormat: 'mcq' | 'mixed' | 'exercise';
    mcqCount: number;
    exerciseCount: number;
    mcqWeight: number;
    exerciseWeight: number;
    schoolName: string;
    className: string;
    teacherName: string;
  };
}

const BLOOM_PROMPT_DESC: Record<string, string> = {
  easy: 'Dễ (Nhận biết theo thang Bloom): tập trung ghi nhớ khái niệm, thông số, dụng cụ, ký hiệu và quy trình cơ bản.',
  medium: 'Trung bình (Thông hiểu theo thang Bloom): giải thích nguyên lý hoạt động, phân biệt, so sánh và mô tả trình tự thao tác.',
  hard: 'Khá (Vận dụng theo thang Bloom): áp dụng kiến thức vào bài tập tính toán, chẩn đoán lỗi, xử lý tình huống thực hành nghề nghiệp.',
  synthesis: 'Tổng hợp (Đầy đủ các mức Bloom): phân bổ hợp lý khoảng 30% Nhận biết, 35% Thông hiểu, 25% Vận dụng và 10% Phân tích/Tổng hợp.',
};

const optionalUpload = (req: Request, res: Response, next: express.NextFunction) => {
  if (req.is('multipart/form-data')) {
    upload.fields([
      { name: 'teachingPlan', maxCount: 1 },
      { name: 'syllabusFiles', maxCount: 12 },
    ])(req, res, next);
  } else {
    next();
  }
};

app.post('/api/generate-material', optionalUpload, async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(400).json({
        error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng kiểm tra mục Settings > Secrets.',
      });
      return;
    }

    let body: GenerateRequestBody;
    if (req.is('multipart/form-data')) {
      const rawPayload = typeof req.body?.payload === 'string' ? req.body.payload : '{}';
      body = safeParseJson<GenerateRequestBody>(rawPayload);
    } else {
      body = (req.body ?? {}) as GenerateRequestBody;
    }

    if (!body || !body.config) {
      res.status(400).json({ error: 'Thiếu thông tin cấu hình tạo học liệu.' });
      return;
    }

    const { sourceContextId, config } = body;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const planFiles = files?.teachingPlan ?? [];
    const syllabusFiles = files?.syllabusFiles ?? [];

    let docs: StoredDocumentBlock[] = [];
    if (planFiles.length > 0 || syllabusFiles.length > 0) {
      for (const f of planFiles) {
        docs.push(await extractFileContent(f, 'plan'));
      }
      for (const f of syllabusFiles) {
        docs.push(await extractFileContent(f, 'syllabus'));
      }
    } else if (sourceContextId) {
      docs = contextStore.get(sourceContextId)?.docs ?? [];
    }

    const safeLessons = Array.isArray(body.targetLessons) && body.targetLessons.length > 0
      ? body.targetLessons
      : [];
    const subjectName = (body.subjectName || 'Môn học / Mô-đun chuyên ngành').trim();
    const scopeTitle = (
      body.scopeTitle ||
      safeLessons[0]?.title ||
      (docs.length > 0 ? 'Nội dung theo tài liệu đã tải lên' : 'Bài học chuyên môn')
    ).trim();

    if (docs.length === 0 && safeLessons.length === 0 && !body.scopeTitle && !body.subjectName) {
      res.status(400).json({
        error: 'Vui lòng tải ít nhất 1 tài liệu hoặc nhập tên bài học / chủ đề cần tạo.',
      });
      return;
    }

    const lessonSummaryText =
      safeLessons.length > 0
        ? safeLessons
            .map(
              (ls, idx) =>
                `${idx + 1}. ${ls.title}\n   - Mục tiêu: ${(ls.objectives || []).join(' ')}\n   - Đề mục kiến thức: ${(ls.topics || []).join(' | ')}`,
            )
            .join('\n')
        : `Chủ đề / Phạm vi: ${scopeTitle}`;

    const dateNow = new Date();
    const dateText = `Ngày ${String(dateNow.getDate()).padStart(2, '0')} tháng ${String(dateNow.getMonth() + 1).padStart(2, '0')} năm ${dateNow.getFullYear()}`;
    const resolvedSchool = (config.schoolName || '').trim() || 'Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang';

    if (config.materialType === 'worksheet') {
      const prompt = `Hãy biên soạn một PHIẾU HỌC TẬP chuẩn sư phạm trường Cao đẳng / Trung cấp nghề Việt Nam${docs.length > 0 ? ' dựa SÁT vào tài liệu đã đính kèm' : ''}.

THÔNG TIN PHẠM VI:
- Môn học / Mô-đun: ${subjectName}
- Phạm vi biên soạn: ${scopeTitle}
- Thời gian thực hiện: ${config.durationMinutes || 45} phút
- Mức độ nhận thức: ${BLOOM_PROMPT_DESC[config.bloomLevel] || BLOOM_PROMPT_DESC.synthesis}
- Nội dung chi tiết các bài học mục tiêu:
${lessonSummaryText}

YÊU CẦU CẤU TRÚC JSON (PHẲNG, ĐẦY ĐỦ):
1. objectives: 3-4 mục tiêu rõ ràng (Kiến thức, Kỹ năng, Thái độ/An toàn).
2. materials: danh sách dụng cụ, thiết bị, tài liệu, vật tư thực hành.
3. guide: danh sách hướng dẫn an toàn lao động và cách thực hiện.
4. tasks: đúng 3 nhiệm vụ theo tiến trình, trong đó trường stage lần lượt là "Khám phá", "Vận dụng", "Tự đánh giá". Mỗi nhiệm vụ gồm stage, title, instructions, questions (mảng câu hỏi), expectedOutput.
5. presentationPrompts: 2-4 gợi ý để sinh viên trình bày kết quả/bảng số liệu.
6. teacherFeedbackGuide: tiêu chí chấm nhanh và hướng dẫn nhận xét cho giảng viên.
7. Mọi câu, ý, câu hỏi đều viết bằng tiếng Việt và kết thúc bằng dấu chấm (.) hoặc dấu chấm hỏi (?).`;

      const worksheetSchema = {
        type: 'object',
        properties: {
          objectives: { type: 'array', items: { type: 'string' } },
          materials: { type: 'array', items: { type: 'string' } },
          guide: { type: 'array', items: { type: 'string' } },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stage: { type: 'string' },
                title: { type: 'string' },
                instructions: { type: 'string' },
                questions: { type: 'array', items: { type: 'string' } },
                expectedOutput: { type: 'string' },
              },
              required: ['stage', 'title', 'instructions', 'questions'],
            },
          },
          presentationPrompts: { type: 'array', items: { type: 'string' } },
          teacherFeedbackGuide: { type: 'string' },
        },
        required: ['objectives', 'tasks'],
      };

      const inputBlocks = buildDocumentInputBlocks(docs, prompt);

      const rawOutput = await runQueuedGemini(async (model) => {
        const interaction = await ai.interactions.create({
          model,
          system_instruction:
            'Bạn là giảng viên trường Cao đẳng nghề Việt Nam. Soạn phiếu học tập bám sát nội dung bài học, ngôn ngữ sư phạm rõ ràng, trả về đúng JSON thuần tiếng Việt.',
          input: inputBlocks,
          generation_config: {
            thinking_level: 'low',
            max_output_tokens: 8192,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: worksheetSchema,
          },
          store: false,
        });
        return interaction.output_text;
      });

      const data = safeParseJson<{
        objectives?: string[];
        materials?: string[];
        guide?: string[];
        preparation?: { materials?: string[]; guide?: string[] };
        tasks?: Array<{
          stage?: string;
          title?: string;
          instructions?: string;
          questions?: string[];
          expectedOutput?: string;
        }>;
        presentationPrompts?: string[];
        teacherFeedbackGuide?: string;
      }>(rawOutput);

      const stages: Array<'Khám phá' | 'Vận dụng' | 'Tự đánh giá'> = [
        'Khám phá',
        'Vận dụng',
        'Tự đánh giá',
      ];
      const normalizeStage = (raw: string | undefined, idx: number): 'Khám phá' | 'Vận dụng' | 'Tự đánh giá' => {
        const s = (raw || '').toLowerCase();
        if (s.includes('khám')) return 'Khám phá';
        if (s.includes('vận')) return 'Vận dụng';
        if (s.includes('đánh')) return 'Tự đánh giá';
        return stages[idx % 3];
      };

      const rawMaterials = data.materials ?? data.preparation?.materials ?? [];
      const rawGuide = data.guide ?? data.preparation?.guide ?? [];

      res.json({
        kind: 'worksheet',
        schoolName: resolvedSchool,
        subjectName,
        lessonTitle: scopeTitle,
        className: (config.className || '').trim(),
        durationMinutes: Math.max(5, Number(config.durationMinutes) || 45),
        dateText,
        teacherName: (config.teacherName || '').trim(),
        objectives: (rawMaterials.length >= 0 && Array.isArray(data.objectives) && data.objectives.length > 0
          ? data.objectives
          : ['Nắm vững kiến thức trọng tâm của bài học.', 'Thực hiện đúng quy trình kỹ thuật và đảm bảo an toàn.']
        ).map(ensureEndingPunctuation),
        preparation: {
          materials: (rawMaterials.length > 0 ? rawMaterials : ['Tài liệu học tập, đề cương bài học.', 'Bút viết, vở ghi hoặc máy tính thực hành.']).map(ensureEndingPunctuation),
          guide: (rawGuide.length > 0 ? rawGuide : ['Đọc kỹ yêu cầu nhiệm vụ trước khi thực hiện.', 'Tuân thủ nội quy lớp học và an toàn lao động.']).map(ensureEndingPunctuation),
        },
        tasks: (Array.isArray(data.tasks) && data.tasks.length > 0
          ? data.tasks
          : [
              {
                stage: 'Khám phá',
                title: 'Tìm hiểu kiến thức trọng tâm',
                instructions: 'Đọc tài liệu và trả lời các câu hỏi gợi mở dưới đây.',
                questions: [`Nêu các nội dung chính của ${scopeTitle}.`],
                expectedOutput: 'Bản tóm tắt ngắn gọn các ý chính.',
              },
            ]
        ).map((t, idx) => ({
          stage: normalizeStage(t.stage, idx),
          title: (t.title || `Nhiệm vụ ${idx + 1}`).trim(),
          instructions: ensureEndingPunctuation(t.instructions || 'Thực hiện theo yêu cầu của giảng viên.'),
          questions: (Array.isArray(t.questions) ? t.questions : []).map(ensureEndingPunctuation).filter(Boolean),
          expectedOutput: ensureEndingPunctuation(t.expectedOutput || 'Hoàn thành đầy đủ câu trả lời trong phiếu.'),
        })),
        presentationPrompts: (Array.isArray(data.presentationPrompts) && data.presentationPrompts.length > 0
          ? data.presentationPrompts
          : ['Trình bày kết quả thảo luận nhóm.', 'Ghi chú những điểm cần lưu ý khi thực hành.']
        ).map(ensureEndingPunctuation),
        teacherFeedbackGuide: ensureEndingPunctuation(
          data.teacherFeedbackGuide || 'Đánh giá dựa trên mức độ hoàn thành nhiệm vụ, độ chính xác chuyên môn và tác phong an toàn.',
        ),
      });
      return;
    }

    // Quiz generation
    const safeMcqCount = config.quizFormat === 'exercise' ? 0 : Math.max(1, Math.min(50, Number(config.mcqCount) || 10));
    const safeExerciseCount = config.quizFormat === 'mcq' ? 0 : Math.max(1, Math.min(10, Number(config.exerciseCount) || 2));
    let mcqWeight = 100;
    let exerciseWeight = 0;
    if (config.quizFormat === 'exercise') {
      mcqWeight = 0;
      exerciseWeight = 100;
    } else if (config.quizFormat === 'mixed') {
      const rawMw = Number(config.mcqWeight);
      mcqWeight = Number.isFinite(rawMw) ? Math.max(10, Math.min(90, rawMw)) : 70;
      exerciseWeight = 100 - mcqWeight;
    }

    const totalExercisePoints = Number(((10 * exerciseWeight) / 100).toFixed(2));
    const perExercisePoints = safeExerciseCount > 0 ? Number((totalExercisePoints / safeExerciseCount).toFixed(2)) : 0;

    const quizPrompt = `Hãy biên soạn một BÀI KIỂM TRA thang điểm 10${docs.length > 0 ? ' bám sát nội dung tài liệu đã đính kèm' : ''}.

THÔNG TIN PHẠM VI:
- Môn học / Mô-đun: ${subjectName}
- Phạm vi kiểm tra: ${scopeTitle}
- Thời gian làm bài: ${config.durationMinutes || 15} phút
- Mức độ nhận thức: ${BLOOM_PROMPT_DESC[config.bloomLevel] || BLOOM_PROMPT_DESC.synthesis}
- Dạng bài kiểm tra: ${
      config.quizFormat === 'mcq'
        ? `100% Trắc nghiệm (${safeMcqCount} câu, tổng 10 điểm)`
        : config.quizFormat === 'exercise'
          ? `100% Bài tập tình huống / thực hành nghề nghiệp (${safeExerciseCount} bài, tổng 10 điểm)`
          : `Kết hợp Trắc nghiệm (${safeMcqCount} câu, ${mcqWeight}% = ${(10 * mcqWeight) / 100} điểm) + Bài tập (${safeExerciseCount} bài, ${exerciseWeight}% = ${totalExercisePoints} điểm)`
    }
- Nội dung chi tiết các bài học mục tiêu:
${lessonSummaryText}

YÊU CẦU CHẤT LƯỢNG:
1. Số lượng câu: đúng ${safeMcqCount} câu trong mảng mcqs và đúng ${safeExerciseCount} bài trong mảng exercises.
2. Với mỗi câu trắc nghiệm:
   - options gồm đúng 4 chuỗi phương án (KHÔNG ghi tiền tố "A.", "B.", "C.", "D.").
   - correctIndex là số 0, 1, 2 hoặc 3 (phân bố đều).
   - explanation ngắn gọn bằng tiếng Việt.
   - bloomTag viết bằng tiếng Việt thuộc: "Nhận biết", "Thông hiểu", "Vận dụng", "Phân tích".
3. Với mỗi bài tập tình huống/thực hành:
   - Bám sát thực tế nghề nghiệp.
   - points xấp xỉ ${perExercisePoints} điểm.
   - rubric là mảng tiêu chí chấm điểm rõ ràng.
   - sampleAnswer là hướng dẫn giải gợi ý đầy đủ.
4. Tất cả nội dung viết bằng tiếng Việt, mọi câu kết thúc nhất quán bằng dấu chấm (.) hoặc dấu chấm hỏi (?).`;

    // Flat, clean schema with minimal strictness to avoid API schema rejections
    const quizProperties: Record<string, unknown> = {
      title: { type: 'string' },
    };
    const quizRequired: string[] = ['title'];

    if (safeMcqCount > 0) {
      quizProperties.mcqs = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            correctIndex: { type: 'number' },
            explanation: { type: 'string' },
            bloomTag: { type: 'string' },
          },
          required: ['question', 'options', 'correctIndex'],
        },
      };
      quizRequired.push('mcqs');
    }

    if (safeExerciseCount > 0) {
      quizProperties.exercises = {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            prompt: { type: 'string' },
            points: { type: 'number' },
            rubric: { type: 'array', items: { type: 'string' } },
            sampleAnswer: { type: 'string' },
            bloomTag: { type: 'string' },
          },
          required: ['title', 'prompt', 'points'],
        },
      };
      quizRequired.push('exercises');
    }

    const quizSchema = {
      type: 'object',
      properties: quizProperties,
      required: quizRequired,
    };

    const inputBlocks = buildDocumentInputBlocks(docs, quizPrompt);

    const rawOutput = await runQueuedGemini(async (model) => {
      const interaction = await ai.interactions.create({
        model,
        system_instruction:
          'Bạn là chuyên gia khảo thí trường Cao đẳng/Trung cấp nghề Việt Nam. Luôn tạo đề kiểm tra chính xác chuyên môn, câu hỏi rõ nghĩa bằng tiếng Việt, và trả về đúng JSON thuần.',
        input: inputBlocks,
        generation_config: {
          thinking_level: 'low',
          max_output_tokens: 8192,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: quizSchema,
        },
        store: false,
      });
      return interaction.output_text;
    });

    const data = safeParseJson<{
      title?: string;
      mcqs?: Array<{
        question?: string;
        options?: string[];
        correctIndex?: number;
        explanation?: string;
        bloomTag?: string;
      }>;
      exercises?: Array<{
        title?: string;
        prompt?: string;
        points?: number;
        rubric?: string[];
        sampleAnswer?: string;
        bloomTag?: string;
      }>;
    }>(rawOutput);

    const stripOptionPrefix = (s: string) => s.replace(/^[A-Da-d][\.\)\:]\s+/, '').trim();

    const mcqs = (safeMcqCount === 0 ? [] : (Array.isArray(data.mcqs) ? data.mcqs : []).slice(0, safeMcqCount)).map((q, idx) => {
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      const fixedOpts: [string, string, string, string] = [
        ensureEndingPunctuation(stripOptionPrefix(String(rawOpts[0] ?? 'Phương án A'))),
        ensureEndingPunctuation(stripOptionPrefix(String(rawOpts[1] ?? 'Phương án B'))),
        ensureEndingPunctuation(stripOptionPrefix(String(rawOpts[2] ?? 'Phương án C'))),
        ensureEndingPunctuation(stripOptionPrefix(String(rawOpts[3] ?? 'Phương án D'))),
      ];
      const idxNum = Math.round(Number(q.correctIndex));
      const safeIdx = Number.isInteger(idxNum) && idxNum >= 0 && idxNum <= 3 ? idxNum : 0;
      return {
        id: `mcq-${idx + 1}`,
        question: ensureEndingPunctuation(String(q.question || `Câu hỏi số ${idx + 1}.`)),
        options: fixedOpts,
        correctIndex: safeIdx,
        explanation: ensureEndingPunctuation(String(q.explanation || 'Đối chiếu với kiến thức trọng tâm trong tài liệu.')),
        bloomTag: normalizeBloomTag(q.bloomTag),
      };
    });

    const rawExercises = safeExerciseCount === 0 ? [] : (Array.isArray(data.exercises) ? data.exercises : []).slice(0, safeExerciseCount);
    const exercises = rawExercises.map((ex, idx) => {
      let pts = perExercisePoints;
      if (idx === rawExercises.length - 1 && rawExercises.length > 0) {
        const prevSum = Number((perExercisePoints * (rawExercises.length - 1)).toFixed(2));
        pts = Number((totalExercisePoints - prevSum).toFixed(2));
      }
      return {
        id: `ex-${idx + 1}`,
        title: String(ex.title || `Bài tập ${idx + 1}`).trim(),
        prompt: ensureEndingPunctuation(String(ex.prompt || '')),
        points: pts > 0 ? pts : Number(ex.points || 0),
        rubric: (Array.isArray(ex.rubric) ? ex.rubric : ['Trình bày đúng yêu cầu đề bài.']).map(ensureEndingPunctuation),
        sampleAnswer: ensureEndingPunctuation(String(ex.sampleAnswer || 'Tham khảo quy trình và kiến thức trong giáo trình.')),
        bloomTag: normalizeBloomTag(ex.bloomTag),
      };
    });

    if (safeMcqCount > 0 && mcqs.length === 0) {
      throw new Error('AI chưa sinh được câu hỏi trắc nghiệm nào. Vui lòng nhấn "Thử lại".');
    }
    if (safeExerciseCount > 0 && exercises.length === 0) {
      throw new Error('AI chưa sinh được bài tập nào. Vui lòng nhấn "Thử lại".');
    }

    res.json({
      kind: 'quiz',
      title: String(data.title || `Bài kiểm tra — ${scopeTitle}`).trim(),
      subjectName,
      lessonTitle: scopeTitle,
      durationMinutes: Math.max(5, Number(config.durationMinutes) || 15),
      totalPoints: 10,
      quizFormat: config.quizFormat,
      mcqWeight,
      exerciseWeight,
      mcqs,
      exercises,
      schoolName: resolvedSchool,
      teacherName: (config.teacherName || '').trim(),
      className: (config.className || '').trim(),
    });
  } catch (err) {
    console.error('[VKTECH-QuizLab] /api/generate-material error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 3. Optional safe proxy for pulling Google Apps Script doGet JSON into Step 3
app.post('/api/fetch-sheet-grades', async (req: Request, res: Response) => {
  try {
    const { webhookUrl } = (req.body ?? {}) as { webhookUrl?: string };
    if (!webhookUrl || typeof webhookUrl !== 'string') {
      res.status(400).json({ error: 'Vui lòng nhập URL Google Apps Script Webhook hợp lệ.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(webhookUrl.trim());
    } catch {
      res.status(400).json({ error: 'Định dạng URL Webhook không hợp lệ.' });
      return;
    }

    const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
    if (parsedUrl.protocol !== 'https:' || !allowedHosts.includes(parsedUrl.hostname)) {
      res.status(400).json({
        error: 'Chỉ hỗ trợ URL Google Apps Script (https://script.google.com/...).',
      });
      return;
    }

    parsedUrl.searchParams.set('action', 'getResults');
    parsedUrl.searchParams.set('t', String(Date.now()));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let response: globalThis.Response;
    try {
      response = await fetch(parsedUrl.toString(), {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      res.status(502).json({
        error: `Không thể đọc dữ liệu từ Google Sheets (mã ${response.status}). Kiểm tra lại quyền truy cập Web App là "Mọi người".`,
      });
      return;
    }

    const text = await response.text();
    try {
      const json = JSON.parse(text);
      if (json && typeof json === 'object' && !Array.isArray(json) && json.ok === false) {
        res.status(422).json({
          error: String(json.error || 'Google Apps Script trả về lỗi khi đọc dữ liệu.'),
        });
        return;
      }
      const rows = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json?.rows)
            ? json.rows
            : Array.isArray(json?.results)
              ? json.results
              : [];
      res.json({ rows });
    } catch {
      res.status(422).json({
        error: 'Webhook chưa trả về JSON khi gọi GET ?action=getResults. Hãy đảm bảo script đã cập nhật hàm doGet() và triển khai dạng Ứng dụng web với quyền truy cập "Mọi người".',
      });
    }
  } catch (err) {
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 4. Short-code shared materials store (cross-device on Express host + optional file persistence)
const SHARED_DATA_DIR = path.resolve(__dirname, 'data');
const SHARED_DATA_FILE = path.join(SHARED_DATA_DIR, 'shared_materials.json');
const MAX_SHARED_RECORDS = 500;

interface ServerSharedRecord {
  code: string;
  kind: 'worksheet' | 'quiz';
  material: Record<string, unknown>;
  webhookUrl?: string;
  durationMinutes?: number;
  createdAt: string;
}

const sharedStore = new Map<string, ServerSharedRecord>();

function loadSharedStoreFromDisk() {
  try {
    if (!fs.existsSync(SHARED_DATA_FILE)) return;
    const raw = fs.readFileSync(SHARED_DATA_FILE, 'utf8');
    const arr = JSON.parse(raw) as ServerSharedRecord[];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item?.code && item?.material && (item.kind === 'worksheet' || item.kind === 'quiz')) {
          sharedStore.set(item.code.toUpperCase(), item);
        }
      }
    }
  } catch (err) {
    console.warn('[VKTECH-QuizLab] Could not load shared_materials.json:', err);
  }
}

function saveSharedStoreToDisk() {
  try {
    if (!fs.existsSync(SHARED_DATA_DIR)) {
      fs.mkdirSync(SHARED_DATA_DIR, { recursive: true });
    }
    const items = Array.from(sharedStore.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MAX_SHARED_RECORDS);
    fs.writeFileSync(SHARED_DATA_FILE, JSON.stringify(items), 'utf8');
  } catch (err) {
    console.warn('[VKTECH-QuizLab] Could not persist shared_materials.json:', err);
  }
}

loadSharedStoreFromDisk();

app.post('/api/shared', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Partial<ServerSharedRecord>;
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) {
      res.status(400).json({ error: 'Mã ngắn không hợp lệ.' });
      return;
    }
    if (body.kind !== 'worksheet' && body.kind !== 'quiz') {
      res.status(400).json({ error: 'Loại tài liệu chia sẻ không hợp lệ.' });
      return;
    }
    if (!body.material || typeof body.material !== 'object') {
      res.status(400).json({ error: 'Thiếu nội dung học liệu.' });
      return;
    }
    const record: ServerSharedRecord = {
      code,
      kind: body.kind,
      material: body.material,
      webhookUrl: typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : undefined,
      durationMinutes: Number(body.durationMinutes || 0) || undefined,
      createdAt: typeof body.createdAt === 'string' ? body.createdAt : new Date().toISOString(),
    };
    sharedStore.set(code, record);
    if (sharedStore.size > MAX_SHARED_RECORDS) {
      const oldest = Array.from(sharedStore.values()).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )[0];
      if (oldest) sharedStore.delete(oldest.code);
    }
    saveSharedStoreToDisk();
    res.json({ ok: true, code });
  } catch (err) {
    console.error('[VKTECH-QuizLab] POST /api/shared error:', err);
    res.status(500).json({ error: 'Không thể lưu đường dẫn chia sẻ.' });
  }
});

app.get('/api/shared/:code', (req: Request, res: Response) => {
  const code = String(req.params.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) {
    res.status(400).json({ error: 'Mã ngắn không hợp lệ.' });
    return;
  }
  const record = sharedStore.get(code);
  if (!record) {
    res.status(404).json({ error: 'Không tìm thấy học liệu tương ứng với mã này.' });
    return;
  }
  res.json({ ok: true, record });
});

app.post('/api/fetch-shared-from-sheet', async (req: Request, res: Response) => {
  try {
    const { webhookUrl, code } = (req.body ?? {}) as { webhookUrl?: string; code?: string };
    const cleanCode = String(code ?? '').trim().toUpperCase();
    if (!webhookUrl || !/^[A-Z0-9]{4,12}$/.test(cleanCode)) {
      res.status(400).json({ error: 'Thiếu URL Webhook hoặc mã ngắn không hợp lệ.' });
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(webhookUrl.trim());
    } catch {
      res.status(400).json({ error: 'URL Webhook không hợp lệ.' });
      return;
    }
    const allowedHosts = ['script.google.com', 'script.googleusercontent.com'];
    if (parsedUrl.protocol !== 'https:' || !allowedHosts.includes(parsedUrl.hostname)) {
      res.status(400).json({ error: 'Chỉ hỗ trợ URL Google Apps Script.' });
      return;
    }
    parsedUrl.searchParams.set('action', 'getExam');
    parsedUrl.searchParams.set('code', cleanCode);
    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'follow',
    });
    if (!response.ok) {
      res.status(502).json({ error: `Không thể truy vấn Google Sheets (${response.status}).` });
      return;
    }
    const json = (await response.json()) as { ok?: boolean; record?: ServerSharedRecord };
    if (!json?.record) {
      res.status(404).json({ error: 'Không tìm thấy mã này trên Google Sheets.' });
      return;
    }
    sharedStore.set(cleanCode, json.record);
    saveSharedStoreToDisk();
    res.json({ ok: true, record: json.record });
  } catch (err) {
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// JSON error handler for Multer upload limits & malformed payloads
app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
  if (!err) {
    next();
    return;
  }
  if (req.path.startsWith('/api/')) {
    if (err instanceof multer.MulterError) {
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Dung lượng tệp vượt quá giới hạn 20MB. Vui lòng nén nhỏ tệp trước khi tải lên.'
          : err.code === 'LIMIT_FILE_COUNT'
            ? 'Số lượng tệp vượt quá giới hạn cho phép (tối đa 1 Kế hoạch + 12 Đề cương/Giáo trình).'
            : `Lỗi tải tệp lên máy chủ: ${err.message}`;
      res.status(400).json({ error: msg });
      return;
    }
    const message = err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý yêu cầu.';
    res.status(500).json({ error: message });
    return;
  }
  next(err);
});

// Mount Vite in dev or static files in production
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VKTECH-QuizLab server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
