import type { QuizData } from '../types.ts';

export const GOOGLE_APPS_SCRIPT_CODE = `// Dán mã này vào Google Sheets > Tiện ích mở rộng > Apps Script
// Sau đó nhấn Triển khai (Deploy) > Bản triển khai mới > Ứng dụng web (Ai có quyền truy cập: Mọi người)
// Script hỗ trợ đồng thời:
//  1. Lưu & tải đề/phiếu học tập bằng mã ngắn (tab "KhoDe")
//  2. Thu điểm sinh viên nộp bài (tab "DiemSV")

function getOrCreateSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length > 0) {
      sheet.appendRow(headers);
    }
  } else if (sheet.getLastRow() === 0 && headers && headers.length > 0) {
    sheet.appendRow(headers);
  }
  return sheet;
}

function doPost(e) {
  var data = JSON.parse(e.postData.contents);

  // Lưu Phiếu học tập / Bài kiểm tra theo mã ngắn
  if (data.action === 'saveExam' || data.action === 'saveMaterial') {
    var storeSheet = getOrCreateSheet_('KhoDe', ['Code', 'Kind', 'RecordJSON', 'CreatedAt']);
    var code = String(data.code || '').toUpperCase().trim();
    var values = storeSheet.getDataRange().getValues();
    var updated = false;
    var payloadStr = JSON.stringify(data.record || data);
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0] || '').toUpperCase().trim() === code) {
        storeSheet.getRange(i + 1, 2, 1, 3).setValues([[data.kind || '', payloadStr, data.createdAt || new Date().toISOString()]]);
        updated = true;
        break;
      }
    }
    if (!updated) {
      storeSheet.appendRow([code, data.kind || '', payloadStr, data.createdAt || new Date().toISOString()]);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, code: code }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Xóa toàn bộ kết quả nộp bài (tab DiemSV)
  if (data.action === 'clearResults') {
    var clearSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('DiemSV');
    if (clearSheet && clearSheet.getLastRow() > 1) {
      clearSheet.deleteRows(2, clearSheet.getLastRow() - 1);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, cleared: true }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Xóa một hoặc nhiều bài nộp cụ thể theo ID hoặc (Mã SV + Tên bài + Thời điểm nộp)
  if (data.action === 'deleteResults') {
    var delSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('DiemSV');
    var removedCount = 0;
    if (delSheet && delSheet.getLastRow() > 1) {
      var idSet = {};
      var idsArr = Array.isArray(data.ids) ? data.ids : [];
      for (var d = 0; d < idsArr.length; d++) {
        if (idsArr[d]) idSet[String(idsArr[d]).trim()] = true;
      }
      var keySet = {};
      var keysArr = Array.isArray(data.keys) ? data.keys : [];
      for (var k = 0; k < keysArr.length; k++) {
        var item = keysArr[k];
        if (item) {
          var ck = String(item.studentId || '').trim().toLowerCase() + '|' +
                   String(item.examTitle || '').trim().toLowerCase() + '|' +
                   String(item.submittedAt || '').slice(0, 19);
          keySet[ck] = true;
        }
      }
      var allVals = delSheet.getDataRange().getValues();
      for (var rIdx = allVals.length - 1; rIdx >= 1; rIdx--) {
        var row = allVals[rIdx];
        var rId = String(row[10] || '').trim();
        var rTime = (row[9] instanceof Date) ? row[9].toISOString() : String(row[9] || '');
        var rCk = String(row[0] || '').trim().toLowerCase() + '|' +
                  String(row[3] || '').trim().toLowerCase() + '|' +
                  rTime.slice(0, 19);
        if ((rId && idSet[rId]) || keySet[rCk]) {
          delSheet.deleteRow(rIdx + 1);
          removedCount++;
        }
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, removed: removedCount }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Lưu kết quả nộp bài của sinh viên
  var sheet = getOrCreateSheet_('DiemSV', [
    'Mã SV', 'Họ và tên', 'Lớp', 'Bài kiểm tra',
    'Số câu đúng', 'Tổng câu', 'Điểm (thang 10)',
    'Thời gian (giây)', 'Số lần rời tab', 'Thời điểm nộp',
    'ID bài nộp', 'Loại tài liệu', 'Ngày kiểm tra', 'Bài làm (JSON)', 'Môn học'
  ]);
  var submittedAt = data.submittedAt || new Date().toISOString();
  var examDate = data.examDate || String(submittedAt).slice(0, 10);
  var answersStr = '';
  try {
    answersStr = data.answers ? JSON.stringify(data.answers) : '';
  } catch (err) {
    answersStr = '';
  }
  sheet.appendRow([
    data.studentId || '',
    data.studentName || data.fullName || '',
    data.className || '',
    data.examTitle || data.quizTitle || '',
    Number(data.correctCount || 0),
    Number(data.totalQuestions || data.totalMcq || 0),
    Number(data.score || 0),
    Number(data.durationSeconds || data.timeSpentSeconds || 0),
    Number(data.tabSwitchCount || data.tabLeaves || 0),
    submittedAt,
    data.id || '',
    data.docType || 'Bài kiểm tra',
    examDate,
    answersStr,
    data.subjectName || ''
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, id: data.id || '' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};

  // Tra cứu đề/phiếu học tập theo mã ngắn: ?action=getExam&code=KT2X9M
  if (params.action === 'getExam' && params.code) {
    var targetCode = String(params.code).toUpperCase().trim();
    var storeSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('KhoDe');
    if (storeSheet) {
      var storeValues = storeSheet.getDataRange().getValues();
      for (var s = 1; s < storeValues.length; s++) {
        if (String(storeValues[s][0] || '').toUpperCase().trim() === targetCode) {
          var rawJson = String(storeValues[s][2] || '');
          try {
            var parsed = JSON.parse(rawJson);
            return ContentService.createTextOutput(JSON.stringify({ ok: true, record: parsed }))
              .setMimeType(ContentService.MimeType.JSON);
          } catch (err) {
            return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'invalid_json' }))
              .setMimeType(ContentService.MimeType.JSON);
          }
        }
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'not_found' }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // Mặc định hoặc ?action=getResults: trả về danh sách điểm sinh viên
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('DiemSV') || ss.getActiveSheet();
  var values = sheet.getDataRange().getValues();
  if (values.length <= 1) {
    return ContentService.createTextOutput(JSON.stringify({ ok: true, data: [] }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var rawTime = r[9];
    var isoTime = (rawTime instanceof Date) ? rawTime.toISOString() : String(rawTime || '');
    var rawExamDate = r[12];
    var examDate = (rawExamDate instanceof Date)
      ? Utilities.formatDate(rawExamDate, ss.getSpreadsheetTimeZone() || 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd')
      : String(rawExamDate || (isoTime ? isoTime.slice(0, 10) : ''));
    var studentId = String(r[0] || '');
    var studentName = String(r[1] || '');
    var examTitle = String(r[3] || '');
    var docType = String(r[11] || (examTitle.toLowerCase().indexOf('phiếu học tập') >= 0 ? 'Phiếu học tập' : 'Bài kiểm tra'));
    var totalQ = Number(r[5] || 0);
    var durSec = Number(r[7] || 0);
    var tabSw = Number(r[8] || 0);
    rows.push({
      id: String(r[10] || ''),
      studentId: studentId,
      fullName: studentName,
      studentName: studentName,
      className: String(r[2] || ''),
      quizTitle: examTitle,
      examTitle: examTitle,
      docType: docType,
      correctCount: Number(r[4] || 0),
      totalMcq: totalQ,
      totalQuestions: totalQ,
      score: Number(r[6] || 0),
      timeSpentSeconds: durSec,
      durationSeconds: durSec,
      tabLeaves: tabSw,
      tabSwitchCount: tabSw,
      submittedAt: isoTime,
      examDate: examDate,
      subjectName: String(r[14] || '')
    });
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: rows }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

export function buildGoogleFormScript(quiz: QuizData, durationMinutes: number): string {
  const safeData = {
    title: quiz.title || 'Bài kiểm tra trắc nghiệm',
    description: `${quiz.schoolName || 'Trường Cao đẳng Công nghệ Việt-Hàn Bắc Giang'} — ${quiz.subjectName || ''} — Thời gian: ${durationMinutes} phút.`,
    mcqs: (quiz.mcqs || []).map((q) => ({
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      explanation: q.explanation || '',
    })),
    exercises: (quiz.exercises || []).map((ex) => ({
      title: ex.title,
      prompt: ex.prompt,
      points: ex.points,
    })),
  };

  return `// Mở https://script.google.com > Dự án mới > dán toàn bộ mã này > nhấn Chạy (Run)
// Kết thúc sẽ tự động tạo Google Form chấm điểm sẵn và in link ngắn trong Nhật ký thực thi.

function taoGoogleFormQuiz() {
  var quiz = ${JSON.stringify(safeData, null, 2)};
  var form = FormApp.create(quiz.title);
  form.setDescription(quiz.description);
  form.setIsQuiz(true);
  form.setCollectEmail(false);

  // Thông tin sinh viên bắt buộc
  form.addTextItem().setTitle('Họ và tên sinh viên').setRequired(true);
  form.addTextItem().setTitle('Mã sinh viên').setRequired(true);
  form.addTextItem().setTitle('Lớp').setRequired(true);

  var mcqTotal = quiz.mcqs.length;
  var exTotalPts = 0;
  for (var e = 0; e < quiz.exercises.length; e++) {
    exTotalPts += Number(quiz.exercises[e].points || 0);
  }
  var mcqPointEach = mcqTotal > 0 ? Math.max(1, Math.round(((10 - exTotalPts) / mcqTotal) * 100) / 100) : 1;

  for (var i = 0; i < mcqTotal; i++) {
    var q = quiz.mcqs[i];
    var item = form.addMultipleChoiceItem();
    item.setTitle('Câu ' + (i + 1) + ': ' + q.question).setRequired(true);
    item.setPoints(Math.round(mcqPointEach));
    var choices = [];
    for (var j = 0; j < q.options.length; j++) {
      choices.push(item.createChoice(q.options[j], j === q.correctIndex));
    }
    item.setChoices(choices);
    if (q.explanation) {
      var fb = FormApp.createFeedback().setText(q.explanation).build();
      item.setFeedbackForIncorrect(fb);
      item.setFeedbackForCorrect(fb);
    }
  }

  for (var k = 0; k < quiz.exercises.length; k++) {
    var ex = quiz.exercises[k];
    var pItem = form.addParagraphTextItem();
    pItem.setTitle('Bài ' + (k + 1) + ' (' + ex.points + ' điểm): ' + ex.title + ' — ' + ex.prompt);
    pItem.setRequired(false);
  }

  Logger.log('LINK PHÁT SINH VIÊN: ' + form.getPublishedUrl());
  Logger.log('LINK CHỈNH SỬA CHO GV: ' + form.getEditUrl());
}`;
}
