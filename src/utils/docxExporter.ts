import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { saveAs } from 'file-saver';
import type { QuizData, WorksheetData } from '../types.ts';
import { safeFilename } from './quizCodec.ts';

const FONT_NAME = 'Times New Roman';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

const noBorders = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};

const thinBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
  left: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
  right: { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
};

function run(text: string, opts?: { bold?: boolean; italics?: boolean; size?: number; color?: string }) {
  return new TextRun({
    text,
    font: FONT_NAME,
    size: opts?.size ?? 24, // 12pt
    bold: opts?.bold ?? false,
    italics: opts?.italics ?? false,
    color: opts?.color ?? '0F172A',
  });
}

function p(children: TextRun[] | string, opts?: { alignment?: (typeof AlignmentType)[keyof typeof AlignmentType]; spaceAfter?: number; spaceBefore?: number; indent?: number }) {
  const runs = typeof children === 'string' ? [run(children)] : children;
  return new Paragraph({
    children: runs,
    alignment: opts?.alignment ?? AlignmentType.LEFT,
    spacing: { before: opts?.spaceBefore ?? 40, after: opts?.spaceAfter ?? 80, line: 276 },
    indent: opts?.indent ? { left: opts.indent } : undefined,
  });
}

function buildAdminHeader(
  schoolName: string,
  rightTitle: string,
  rightSubtitle: string,
) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: noBorders,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 48, type: WidthType.PERCENTAGE },
            children: [
              p([run(schoolName.toUpperCase(), { bold: true, size: 22 })], { alignment: AlignmentType.CENTER, spaceAfter: 20 }),
              p([run('————————', { size: 18, color: '64748B' })], { alignment: AlignmentType.CENTER, spaceAfter: 40 }),
            ],
          }),
          new TableCell({
            width: { size: 52, type: WidthType.PERCENTAGE },
            children: [
              p([run(rightTitle.toUpperCase(), { bold: true, size: 24 })], { alignment: AlignmentType.CENTER, spaceAfter: 20 }),
              p([run(rightSubtitle, { italics: true, size: 22 })], { alignment: AlignmentType.CENTER, spaceAfter: 20 }),
              p([run('————————', { size: 18, color: '64748B' })], { alignment: AlignmentType.CENTER, spaceAfter: 40 }),
            ],
          }),
        ],
      }),
    ],
  });
}

export async function exportWorksheetDocx(ws: WorksheetData): Promise<void> {
  const schoolName = (ws.schoolName || '').trim() || 'Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang';
  const objectives = Array.isArray(ws.objectives) ? ws.objectives : [];
  const materials = Array.isArray(ws.preparation?.materials) ? ws.preparation.materials : [];
  const guide = Array.isArray(ws.preparation?.guide) ? ws.preparation.guide : [];
  const tasks = Array.isArray(ws.tasks) ? ws.tasks : [];
  const presentationPrompts = Array.isArray(ws.presentationPrompts) ? ws.presentationPrompts : [];

  const children: Array<Paragraph | Table> = [
    buildAdminHeader(
      schoolName,
      'PHIẾU HỌC TẬP',
      `Thời gian thực hiện: ${ws.durationMinutes || 45} phút`,
    ),
    p([run(`Môn học / Mô-đun: `, { bold: true }), run(ws.subjectName || '................')], { spaceBefore: 120, spaceAfter: 40 }),
    p([run(`Bài học: `, { bold: true }), run(ws.lessonTitle)], { spaceAfter: 40 }),
    p(
      [
        run('Lớp: ', { bold: true }),
        run(ws.className || '................'),
        run('      Giảng viên: ', { bold: true }),
        run(ws.teacherName || '................'),
        run('      Ngày: ', { bold: true }),
        run(ws.dateText || '................'),
      ],
      { spaceAfter: 140 },
    ),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: thinBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 65, type: WidthType.PERCENTAGE },
              children: [p([run('Họ và tên sinh viên / Nhóm: ..............................................', { size: 22 })], { spaceAfter: 40, spaceBefore: 40 })],
            }),
            new TableCell({
              width: { size: 35, type: WidthType.PERCENTAGE },
              children: [p([run('Mã SV: ..........................', { size: 22 })], { spaceAfter: 40, spaceBefore: 40 })],
            }),
          ],
        }),
      ],
    }),
    // I. Mục tiêu
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [run('I. MỤC TIÊU HỌC TẬP', { bold: true, size: 26, color: '0369A1' })],
      spacing: { before: 240, after: 80 },
    }),
    ...objectives.map((obj) => p([run(`• ${obj || ''}`, { size: 23 })], { indent: 260, spaceAfter: 50 })),
    // II. Chuẩn bị & Hướng dẫn
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [run('II. CHUẨN BỊ & HƯỚNG DẪN', { bold: true, size: 26, color: '0369A1' })],
      spacing: { before: 200, after: 80 },
    }),
    p([run('1. Dụng cụ, thiết bị và tài liệu chuẩn bị:', { bold: true, size: 23 })], { spaceAfter: 40 }),
    ...materials.map((m) => p([run(`- ${m || ''}`, { size: 23 })], { indent: 260, spaceAfter: 40 })),
    p([run('2. Hướng dẫn thực hiện và an toàn lao động:', { bold: true, size: 23 })], { spaceBefore: 80, spaceAfter: 40 }),
    ...guide.map((g) => p([run(`- ${g || ''}`, { size: 23 })], { indent: 260, spaceAfter: 40 })),
    // III. Nhiệm vụ học tập
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [run('III. NHIỆM VỤ HỌC TẬP', { bold: true, size: 26, color: '0369A1' })],
      spacing: { before: 200, after: 80 },
    }),
  ];

  tasks.forEach((task, idx) => {
    const tQuestions = Array.isArray(task?.questions) ? task.questions : [];
    const tStage = String(task?.stage || 'Nhiệm vụ').toUpperCase();
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: thinBorders,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                shading: { fill: 'F1F5F9' },
                children: [
                  p([run(`${idx + 1}. [${tStage}] ${task?.title || ''}`, { bold: true, size: 23, color: '0F172A' })], { spaceBefore: 60, spaceAfter: 40 }),
                ],
              }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({
                children: [
                  p([run('Hướng dẫn: ', { bold: true, italics: true, size: 22 }), run(task?.instructions || '', { italics: true, size: 22 })], { spaceBefore: 60, spaceAfter: 60 }),
                  ...tQuestions.map((qText, qi) => p([run(`${qi + 1}) ${qText || ''}`, { size: 22 })], { indent: 220, spaceAfter: 40 })),
                  p([run('Sản phẩm / Kết quả cần đạt: ', { bold: true, size: 22 }), run(task?.expectedOutput || '', { size: 22 })], { spaceBefore: 60, spaceAfter: 60 }),
                ],
              }),
            ],
          }),
        ],
      }),
      p('', { spaceAfter: 80 }),
    );
  });

  // IV. Không gian trình bày
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [run('IV. KHÔNG GIAN TRÌNH BÀY KẾT QUẢ', { bold: true, size: 26, color: '0369A1' })],
      spacing: { before: 160, after: 80 },
    }),
    ...presentationPrompts.map((pr) => p([run(`• ${pr || ''}`, { size: 22, italics: true, color: '334155' })], { indent: 220, spaceAfter: 40 })),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: thinBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              children: Array.from({ length: 8 }, () =>
                p([run('........................................................................................................................................', { size: 20, color: '94A3B8' })], { spaceBefore: 80, spaceAfter: 80 }),
              ),
            }),
          ],
        }),
      ],
    }),
    // V. Nhận xét GV
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [run('V. NHẬN XÉT CỦA GIẢNG VIÊN', { bold: true, size: 26, color: '0369A1' })],
      spacing: { before: 220, after: 80 },
    }),
    p([run('Tiêu chí đánh giá nhanh: ', { bold: true, size: 22 }), run(ws.teacherFeedbackGuide, { italics: true, size: 22 })], { spaceAfter: 80 }),
    p([run('Nhận xét: ................................................................................................................................', { size: 22 })], { spaceAfter: 80 }),
    p([run('................................................................................................................................................', { size: 22 })], { spaceAfter: 120 }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: noBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [p([run('ĐIỂM ĐÁNH GIÁ: ......... / 10', { bold: true, size: 24 })], { spaceBefore: 80 })],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [
                p([run('GIẢNG VIÊN HƯỚNG DẪN', { bold: true, size: 22 })], { alignment: AlignmentType.CENTER, spaceAfter: 20 }),
                p([run('(Ký và ghi rõ họ tên)', { italics: true, size: 20, color: '64748B' })], { alignment: AlignmentType.CENTER }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 1080 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  run('VKTECH-QuizLab  ·  Trang ', { size: 18, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], font: FONT_NAME, size: 18, color: '64748B' }),
                  run(' / ', { size: 18, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT_NAME, size: 18, color: '64748B' }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `PhieuHocTap_${safeFilename(ws.lessonTitle)}.docx`);
}

export async function exportQuizDocx(quiz: QuizData): Promise<void> {
  const schoolName = (quiz.schoolName || '').trim() || 'Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang';
  const mcqs = Array.isArray(quiz.mcqs) ? quiz.mcqs : [];
  const exercises = Array.isArray(quiz.exercises) ? quiz.exercises : [];
  const mcqPointsTotal = Number(((10 * (quiz.mcqWeight ?? 100)) / 100).toFixed(2));
  const perMcqPt = mcqs.length > 0 ? (mcqPointsTotal / mcqs.length).toFixed(2) : '0';

  const children: Array<Paragraph | Table> = [
    // === BẢN ĐỀ PHÁT SINH VIÊN ===
    buildAdminHeader(
      schoolName,
      quiz.title || 'BÀI KIỂM TRA',
      `Thời gian làm bài: ${quiz.durationMinutes || 15} phút (Không kể phát đề)`,
    ),
    p([run('Môn học / Mô-đun: ', { bold: true }), run(quiz.subjectName || '................')], { spaceBefore: 100, spaceAfter: 30 }),
    p([run('Phạm vi kiểm tra: ', { bold: true }), run(quiz.lessonTitle || '................')], { spaceAfter: 80 }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: thinBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [p([run('Họ và tên SV: ................................................', { size: 22 })], { spaceAfter: 40, spaceBefore: 40 })],
            }),
            new TableCell({
              width: { size: 25, type: WidthType.PERCENTAGE },
              children: [p([run('Mã SV: .....................', { size: 22 })], { spaceAfter: 40, spaceBefore: 40 })],
            }),
            new TableCell({
              width: { size: 25, type: WidthType.PERCENTAGE },
              children: [p([run('Lớp: .......................', { size: 22 })], { spaceAfter: 40, spaceBefore: 40 })],
            }),
          ],
        }),
      ],
    }),
    p([run('Lưu ý: Sinh viên khoanh tròn vào một phương án đúng nhất đối với phần trắc nghiệm và trình bày rõ ràng phần bài tập.', { italics: true, size: 21, color: '475569' })], { spaceBefore: 80, spaceAfter: 100 }),
  ];

  // Part I: MCQ
  if (mcqs.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [
          run(
            `PHẦN ${exercises.length > 0 ? 'I' : 'DUY NHẤT'}. TRẮC NGHIỆM (${mcqPointsTotal} điểm — ${mcqs.length} câu, mỗi câu ${perMcqPt} điểm)`,
            { bold: true, size: 24, color: '0369A1' },
          ),
        ],
        spacing: { before: 140, after: 80 },
      }),
    );

    mcqs.forEach((q, idx) => {
      const opts = Array.isArray(q?.options) ? q.options : [];
      children.push(
        p([run(`Câu ${idx + 1}. `, { bold: true, size: 23 }), run(q?.question || '', { size: 23 })], { spaceBefore: 80, spaceAfter: 40 }),
        ...opts.map((opt, oi) =>
          p([run(`${OPTION_LETTERS[oi] || String(oi + 1)}. `, { bold: true, size: 22 }), run(opt || '', { size: 22 })], { indent: 360, spaceAfter: 24 }),
        ),
      );
    });
  }

  // Part II: Exercises
  if (exercises.length > 0) {
    const exTotalPts = Number(((10 * (quiz.exerciseWeight ?? 0)) / 100).toFixed(2));
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [
          run(
            `PHẦN ${mcqs.length > 0 ? 'II' : 'DUY NHẤT'}. BÀI TẬP THỰC HÀNH / TÌNH HUỐNG (${exTotalPts} điểm — ${exercises.length} bài)`,
            { bold: true, size: 24, color: '0369A1' },
          ),
        ],
        spacing: { before: 200, after: 80 },
      }),
    );

    exercises.forEach((ex, idx) => {
      children.push(
        p([run(`Bài ${idx + 1} (${ex?.points ?? 0} điểm): ${ex?.title || ''}`, { bold: true, size: 23 })], { spaceBefore: 100, spaceAfter: 40 }),
        p([run(ex?.prompt || '', { size: 23 })], { indent: 200, spaceAfter: 100 }),
      );
    });
  }

  children.push(
    p([run('--- HẾT ĐỀ KIỂM TRA ---', { bold: true, size: 22, color: '475569' })], { alignment: AlignmentType.CENTER, spaceBefore: 240, spaceAfter: 120 }),
    // === NGẮT TRANG RIÊNG CHO ĐÁP ÁN & HƯỚNG DẪN CHẤM ===
    new Paragraph({ children: [new PageBreak()] }),
    buildAdminHeader(
      schoolName,
      'ĐÁP ÁN & HƯỚNG DẪN CHẤM',
      `Tài liệu dành riêng cho Giảng viên — ${quiz.title || 'BÀI KIỂM TRA'}`,
    ),
    p([run('Môn học / Mô-đun: ', { bold: true }), run(quiz.subjectName || '................')], { spaceBefore: 100, spaceAfter: 80 }),
  );

  // Answer table for MCQ
  if (mcqs.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [run('I. BẢNG ĐÁP ÁN TRẮC NGHIỆM', { bold: true, size: 24, color: '0369A1' })],
        spacing: { before: 120, after: 80 },
      }),
    );

    const cols = 5;
    const rows: TableRow[] = [];
    for (let i = 0; i < mcqs.length; i += cols) {
      const slice = mcqs.slice(i, i + cols);
      rows.push(
        new TableRow({
          children: Array.from({ length: cols }, (_, ci) => {
            const q = slice[ci];
            const letter = OPTION_LETTERS[q?.correctIndex ?? 0] || 'A';
            return new TableCell({
              width: { size: 20, type: WidthType.PERCENTAGE },
              shading: q ? { fill: 'F8FAFC' } : undefined,
              children: [
                p(
                  q
                    ? [run(`Câu ${i + ci + 1}: `, { bold: true, size: 22 }), run(letter, { bold: true, size: 22, color: '0369A1' })]
                    : [run('', { size: 22 })],
                  { alignment: AlignmentType.CENTER, spaceBefore: 40, spaceAfter: 40 },
                ),
              ],
            });
          }),
        }),
      );
    }

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: thinBorders,
        rows,
      }),
      p([run('Giải thích chi tiết:', { bold: true, size: 22 })], { spaceBefore: 140, spaceAfter: 60 }),
      ...mcqs.map((q, idx) =>
        p(
          [
            run(`Câu ${idx + 1} (${OPTION_LETTERS[q?.correctIndex ?? 0] || 'A'}): `, { bold: true, size: 21 }),
            run(q?.explanation || '', { size: 21 }),
          ],
          { indent: 200, spaceAfter: 36 },
        ),
      ),
    );
  }

  // Rubric & Sample Answer for Exercises
  if (exercises.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [run(`${mcqs.length > 0 ? 'II' : 'I'}. BIỂU ĐIỂM & ĐÁP ÁN GỢI Ý PHẦN BÀI TẬP`, { bold: true, size: 24, color: '0369A1' })],
        spacing: { before: 200, after: 80 },
      }),
    );

    exercises.forEach((ex, idx) => {
      const rubricList = Array.isArray(ex?.rubric) ? ex.rubric : [];
      children.push(
        p([run(`Bài ${idx + 1} (${ex?.points ?? 0} điểm): ${ex?.title || ''}`, { bold: true, size: 23 })], { spaceBefore: 100, spaceAfter: 40 }),
        p([run('Tiêu chí chấm điểm (Rubric):', { bold: true, italics: true, size: 22 })], { indent: 200, spaceAfter: 30 }),
        ...rubricList.map((r) => p([run(`• ${r || ''}`, { size: 22 })], { indent: 400, spaceAfter: 24 })),
        p([run('Đáp án / Hướng dẫn giải gợi ý: ', { bold: true, size: 22 }), run(ex?.sampleAnswer || '', { size: 22 })], { indent: 200, spaceBefore: 40, spaceAfter: 80 }),
      );
    });
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 1080 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  run('VKTECH-QuizLab  ·  Trang ', { size: 18, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], font: FONT_NAME, size: 18, color: '64748B' }),
                  run(' / ', { size: 18, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT_NAME, size: 18, color: '64748B' }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `BaiKiemTra_${safeFilename(quiz.title)}.docx`);
}
