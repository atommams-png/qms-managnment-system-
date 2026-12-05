// ============================================================
// EXAM ROUTES
// ============================================================

import express from 'express';
import pool from '../db.js';
import { generateUUID, generateCode } from '../utils.js';

const router = express.Router();
let hasQuestionNegativeMarksColumn;
let questionColumnsEnsured = false;
let examColumnsEnsured = false;

export async function ensureExamColumns() {
  if (examColumnsEnsured) return;
  try {
    const [rows] = await pool.execute(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'exams'
    `);
    const cols = rows.map(r => r.COLUMN_NAME);
    if (!cols.includes('registration_fields')) {
      await pool.execute("ALTER TABLE exams ADD COLUMN registration_fields JSON DEFAULT NULL AFTER question_timer");
    }
    examColumnsEnsured = true;
  } catch (err) {
    console.error('Error ensuring exam columns:', err);
  }
}

export async function ensureQuestionColumns() {
  if (questionColumnsEnsured) return;
  try {
    const [typeCol] = await pool.execute(`
      SELECT DATA_TYPE 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'questions' 
        AND COLUMN_NAME = 'type'
    `);
    if (typeCol.length > 0 && typeCol[0].DATA_TYPE === 'enum') {
      await pool.execute("ALTER TABLE questions MODIFY COLUMN type VARCHAR(50) NOT NULL DEFAULT 'mcq'");
    }

    const [caCol] = await pool.execute(`
      SELECT IS_NULLABLE, COLUMN_DEFAULT 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'questions' 
        AND COLUMN_NAME = 'correct_answer'
    `);
    if (caCol.length > 0 && caCol[0].IS_NULLABLE === 'NO' && caCol[0].COLUMN_DEFAULT === null) {
      await pool.execute("ALTER TABLE questions MODIFY COLUMN correct_answer INT DEFAULT 0");
    }

    const [rows] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'questions'
    `);
    const cols = rows.map(r => r.COLUMN_NAME);

    if (!cols.includes('negative_marks')) {
      try {
        await pool.execute("ALTER TABLE questions ADD COLUMN negative_marks DECIMAL(5, 2) DEFAULT NULL AFTER marks");
      } catch (colErr) {
        console.warn('Could not add negative_marks column:', colErr.message);
      }
    }
    if (!cols.includes('audio_url')) {
      await pool.execute("ALTER TABLE questions ADD COLUMN audio_url LONGTEXT DEFAULT NULL AFTER image_url");
    }
    if (!cols.includes('model_answer')) {
      await pool.execute("ALTER TABLE questions ADD COLUMN model_answer LONGTEXT DEFAULT NULL AFTER audio_url");
    }
    if (!cols.includes('max_duration')) {
      await pool.execute("ALTER TABLE questions ADD COLUMN max_duration INT DEFAULT 60 AFTER model_answer");
    }

    questionColumnsEnsured = true;
  } catch (err) {
    console.error('Error ensuring question columns:', err);
  }
}

const supportsQuestionNegativeMarks = async () => {
  if (hasQuestionNegativeMarksColumn !== undefined) {
    return hasQuestionNegativeMarksColumn;
  }

  const [rows] = await pool.execute(
    `SELECT 1
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'questions'
       AND COLUMN_NAME = 'negative_marks'
     LIMIT 1`
  );

  hasQuestionNegativeMarksColumn = rows.length > 0;
  return hasQuestionNegativeMarksColumn;
};

// Helper function to safely parse JSON
const safeJsonParse = (jsonString, defaultValue = null) => {
  if (!jsonString) return defaultValue;
  try {
    return JSON.parse(jsonString);
  } catch (error) {
    console.warn('Failed to parse JSON:', jsonString, error.message);
    return defaultValue;
  }
};

const parseOptions = (rawOptions) => {
  if (Array.isArray(rawOptions)) return rawOptions;
  if (typeof rawOptions !== 'string') return [];

  const parsed = safeJsonParse(rawOptions, null);
  if (Array.isArray(parsed)) return parsed;

  // Backward compatibility for legacy rows saved as comma-separated text
  return rawOptions
    .split(',')
    .map(opt => opt.trim())
    .filter(Boolean);
};

const toMySqlDateTime = (value) => {
  if (!value) return null;

  const str = String(value).trim();
  // Match YYYY-MM-DD with optional time part
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const year = match[1];
    const month = match[2];
    const day = match[3];
    const hour = match[4] || '00';
    const minute = match[5] || '00';
    const second = match[6] || '00';
    return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  }

  // Fallback for Date instances or unrecognized formats
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds()
  )}`;
};

// ============================================================
// IN-MEMORY EXAM CACHE (Reduces DB query load during exam start)
// ============================================================
const examCache = new Map();

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export const clearExamCache = (examIdOrCode) => {
  if (!examIdOrCode) {
    examCache.clear();
  } else {
    for (const [key, val] of examCache.entries()) {
      if (key.includes(examIdOrCode) || (val.data && (val.data.id === examIdOrCode || val.data.code === examIdOrCode))) {
        examCache.delete(key);
      }
    }
  }
};

const parseRegistrationFields = (rawFields) => {
  if (!rawFields) return [];
  let parsed = rawFields;
  if (typeof rawFields === 'string') {
    parsed = safeJsonParse(rawFields, []);
  }
  return Array.isArray(parsed) ? parsed : [];
};

const normalizeRegistrationFieldsInput = (fields) => {
  if (!Array.isArray(fields)) return [];
  const allowedTypes = new Set(['text', 'number', 'textarea', 'select', 'date', 'file']);
  return fields
    .map((f, idx) => {
      const label = String(f?.label ?? '').trim();
      if (!label) return null;
      const type = allowedTypes.has(f?.type) ? f.type : 'text';
      const id = String(f?.id ?? '').trim() || `field_${idx + 1}`;
      const placeholder = f?.placeholder ? String(f.placeholder).trim() : '';
      const required = Boolean(f?.required);
      const options = type === 'select' && Array.isArray(f?.options)
        ? f.options.map(o => String(o).trim()).filter(Boolean)
        : undefined;
      return {
        id,
        label,
        type,
        ...(placeholder ? { placeholder } : {}),
        required,
        ...(options ? { options } : {})
      };
    })
    .filter(Boolean);
};

// ============================================================
// GET ALL EXAMS
// ============================================================
router.get('/', async (req, res) => {
  try {
    await ensureExamColumns();
    const [exams] = await pool.execute(`
      SELECT e.*,
             COALESCE(q.question_count, 0) AS question_count,
             COALESCE(c.candidate_count, 0) AS candidate_count,
             COALESCE(ea.submitted_count, 0) AS submitted_count
      FROM exams e
      LEFT JOIN (
        SELECT exam_id, COUNT(*) AS question_count
        FROM questions
        GROUP BY exam_id
      ) q ON e.id = q.exam_id
      LEFT JOIN (
        SELECT exam_id, COUNT(*) AS candidate_count
        FROM candidates
        GROUP BY exam_id
      ) c ON e.id = c.exam_id
      LEFT JOIN (
        SELECT exam_id, COUNT(*) AS submitted_count
        FROM exam_attempts
        WHERE is_submitted = 1
        GROUP BY exam_id
      ) ea ON e.id = ea.exam_id
      ORDER BY e.created_at DESC
    `);

    const normalizedExams = exams.map(exam => ({
      ...exam,
      registrationFields: parseRegistrationFields(exam.registration_fields)
    }));

    res.json({
      success: true,
      data: normalizedExams
    });
  } catch (error) {
    console.error('Get exams error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET EXAM BY CODE (for candidates)
// ============================================================
router.get('/code/:code', async (req, res) => {
  try {
    const { code } = req.params;
    const cacheKey = `code_${code}`;
    const cached = examCache.get(cacheKey);

    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
      return res.json({
        success: true,
        data: cached.data
      });
    }

    const [exams] = await pool.execute(
      'SELECT * FROM exams WHERE code = ? AND is_active = 1',
      [code]
    );

    if (exams.length === 0) {
      return res.status(404).json({ error: 'Exam not found or not active' });
    }

    await ensureExamColumns();
    await ensureQuestionColumns();

    // Get questions for this exam
    const [questions] = await pool.execute(
      'SELECT * FROM questions WHERE exam_id = ? ORDER BY display_order',
      [exams[0].id]
    );

    // Parse JSON fields
    const parsedQuestions = questions.map(q => ({
      ...q,
      options: parseOptions(q.options),
      optionImages: safeJsonParse(q.option_images),
      audioUrl: q.audio_url,
      modelAnswer: q.model_answer,
      maxDuration: q.max_duration ? Number(q.max_duration) : 60
    }));

    const exam = exams[0];
    exam.questions = parsedQuestions;
    exam.registrationFields = parseRegistrationFields(exam.registration_fields);

    examCache.set(cacheKey, { timestamp: Date.now(), data: exam });
    examCache.set(`id_${exam.id}`, { timestamp: Date.now(), data: exam });

    res.json({
      success: true,
      data: exam
    });
  } catch (error) {
    console.error('Get exam by code error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET EXAM BY ID
// ============================================================
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = `id_${id}`;
    const cached = examCache.get(cacheKey);

    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
      return res.json({
        success: true,
        data: cached.data
      });
    }

    const [exams] = await pool.execute(
      'SELECT * FROM exams WHERE id = ?',
      [id]
    );

    if (exams.length === 0) {
      return res.status(404).json({ error: 'Exam not found' });
    }

    await ensureExamColumns();
    await ensureQuestionColumns();

    // Get questions for this exam
    const [questions] = await pool.execute(
      'SELECT * FROM questions WHERE exam_id = ? ORDER BY display_order',
      [id]
    );

    // Parse JSON fields in questions
    const parsedQuestions = questions.map(q => ({
      ...q,
      options: parseOptions(q.options),
      optionImages: safeJsonParse(q.option_images),
      audioUrl: q.audio_url,
      modelAnswer: q.model_answer,
      maxDuration: q.max_duration ? Number(q.max_duration) : 60
    }));

    const exam = exams[0];
    exam.questions = parsedQuestions;
    exam.registrationFields = parseRegistrationFields(exam.registration_fields);

    examCache.set(cacheKey, { timestamp: Date.now(), data: exam });
    if (exam.code) {
      examCache.set(`code_${exam.code}`, { timestamp: Date.now(), data: exam });
    }

    res.json({
      success: true,
      data: exam
    });
  } catch (error) {
    console.error('Get exam error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// CREATE EXAM
// ============================================================
router.post('/', async (req, res) => {
  try {
    await ensureExamColumns();
    const { name, settings, startDateTime, endDateTime, registrationFields } = req.body;
    const normalizedStartDateTime = toMySqlDateTime(startDateTime);
    const normalizedEndDateTime = toMySqlDateTime(endDateTime);
    const normalizedRegistrationFields = normalizeRegistrationFieldsInput(registrationFields);

    if (!name || !settings) {
      return res.status(400).json({ error: 'Name and settings required' });
    }

    const id = generateUUID();
    const code = generateCode();

    await pool.execute(
      `INSERT INTO exams (
        id, name, code, duration, marks_per_question, negative_marks,
        show_result, random_order, fullscreen_mode, tab_switch_detection,
        max_tab_switches, navigation_panel, question_timer, registration_fields,
        start_date_time, end_date_time, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        id, name, code,
        settings.duration || 60,
        settings.marksPerQuestion || 1,
        settings.negativeMarks || 0,
        settings.showResult ? 1 : 0,
        settings.randomOrder ? 1 : 0,
        settings.fullscreenMode ? 1 : 0,
        settings.tabSwitchDetection ? 1 : 0,
        settings.maxTabSwitches || 0,
        settings.navigationPanel ? 1 : 0,
        settings.questionTimer || 0,
        normalizedRegistrationFields.length > 0 ? JSON.stringify(normalizedRegistrationFields) : null,
        normalizedStartDateTime,
        normalizedEndDateTime
      ]
    );

    res.json({
      success: true,
      data: {
        id,
        name,
        code,
        ...settings,
        registrationFields: normalizedRegistrationFields,
        startDateTime: normalizedStartDateTime,
        endDateTime: normalizedEndDateTime
      },
      message: 'Exam created successfully'
    });
  } catch (error) {
    console.error('Create exam error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// UPDATE EXAM
// ============================================================
router.put('/:id', async (req, res) => {
  try {
    await ensureExamColumns();
    const { id } = req.params;
    const { name, settings, registrationFields } = req.body;
    const normalizedStartDateTime = toMySqlDateTime(req.body.startDateTime);
    const normalizedEndDateTime = toMySqlDateTime(req.body.endDateTime);
    const hasRegistrationFields = Array.isArray(registrationFields);
    const normalizedRegistrationFields = hasRegistrationFields
      ? normalizeRegistrationFieldsInput(registrationFields)
      : null;

    if (!name || !settings) {
      return res.status(400).json({ error: 'Name and settings required' });
    }

    await pool.execute(
      `UPDATE exams SET
        name = ?,
        duration = ?,
        marks_per_question = ?,
        negative_marks = ?,
        show_result = ?,
        random_order = ?,
        fullscreen_mode = ?,
        tab_switch_detection = ?,
        max_tab_switches = ?,
        navigation_panel = ?,
        question_timer = ?,
        ${hasRegistrationFields ? 'registration_fields = ?,' : ''}
        start_date_time = ?,
        end_date_time = ?,
        updated_at = NOW()
      WHERE id = ?`,
      [
        name,
        settings.duration || 60,
        settings.marksPerQuestion || 1,
        settings.negativeMarks || 0,
        settings.showResult ? 1 : 0,
        settings.randomOrder ? 1 : 0,
        settings.fullscreenMode ? 1 : 0,
        settings.tabSwitchDetection ? 1 : 0,
        settings.maxTabSwitches || 0,
        settings.navigationPanel ? 1 : 0,
        settings.questionTimer || 0,
        ...(hasRegistrationFields
          ? [normalizedRegistrationFields.length > 0 ? JSON.stringify(normalizedRegistrationFields) : null]
          : []),
        normalizedStartDateTime,
        normalizedEndDateTime,
        id
      ]
    );

    clearExamCache(id);

    res.json({
      success: true,
      message: 'Exam updated successfully'
    });
  } catch (error) {
    console.error('Update exam error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// TOGGLE EXAM ACTIVE STATUS
// ============================================================
router.patch('/:id/toggle', async (req, res) => {
  try {
    const { id } = req.params;

    await pool.execute(
      'UPDATE exams SET is_active = !is_active WHERE id = ?',
      [id]
    );

    clearExamCache(id);

    const [updated] = await pool.execute(
      'SELECT is_active FROM exams WHERE id = ?',
      [id]
    );

    res.json({
      success: true,
      data: { isActive: updated[0].is_active },
      message: 'Exam status toggled'
    });
  } catch (error) {
    console.error('Toggle exam error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// DELETE EXAM
// ============================================================
router.delete('/:id', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;

    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Manual cascade for compatibility with existing databases that may lack FK cascade.
    await connection.execute('DELETE FROM exam_results WHERE exam_id = ?', [id]);
    await connection.execute('DELETE FROM exam_attempts WHERE exam_id = ?', [id]);
    await connection.execute('DELETE FROM candidates WHERE exam_id = ?', [id]);
    await connection.execute('DELETE FROM questions WHERE exam_id = ?', [id]);
    const [result] = await connection.execute('DELETE FROM exams WHERE id = ?', [id]);

    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Exam not found' });
    }

    await connection.commit();
    clearExamCache(id);

    res.json({
      success: true,
      message: 'Exam deleted successfully'
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch {}
    }
    console.error('Delete exam error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// ============================================================
// ADD QUESTION TO EXAM
// ============================================================
router.post('/:examId/questions', async (req, res) => {
  try {
    await ensureQuestionColumns();
    const { examId } = req.params;
    const {
      type, text, imageUrl, options, correctAnswer, optionImages,
      marks, negativeMarks, section, passage, passageGroupId,
      audioUrl, modelAnswer, maxDuration
    } = req.body;

    const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(type);

    if (!type) {
      return res.status(400).json({ error: 'Question type is required' });
    }

    if (!isAudioType && (!text || !options || correctAnswer === undefined)) {
      return res.status(400).json({ error: 'Required fields missing for objective question' });
    }

    if (isAudioType && !text && !audioUrl) {
      return res.status(400).json({ error: 'Question prompt text or audio is required' });
    }

    const id = generateUUID();

    // Get max display order
    const [orderResult] = await pool.execute(
      'SELECT MAX(display_order) as max_order FROM questions WHERE exam_id = ?',
      [examId]
    );
    const displayOrder = (orderResult[0].max_order || 0) + 1;

    const finalOptions = Array.isArray(options) ? options : [];
    const finalCorrectAnswer = correctAnswer !== undefined && correctAnswer !== null ? Number(correctAnswer) : 0;
    const finalDuration = maxDuration ? parseInt(maxDuration, 10) : 60;
    const finalText = text ? text.trim() : (isAudioType ? '(Listen to audio prompt)' : '');

    const canStoreQuestionNegativeMarks = await supportsQuestionNegativeMarks();

    const insertQuery = canStoreQuestionNegativeMarks
      ? `INSERT INTO questions (
          id, exam_id, type, text, image_url, audio_url, model_answer, max_duration,
          options, correct_answer, option_images, display_order, marks, negative_marks,
          section, passage, passage_group_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      : `INSERT INTO questions (
          id, exam_id, type, text, image_url, audio_url, model_answer, max_duration,
          options, correct_answer, option_images, display_order, marks,
          section, passage, passage_group_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    const insertValues = canStoreQuestionNegativeMarks
      ? [
          id, examId, type, finalText, imageUrl || null, audioUrl || null, modelAnswer || null, finalDuration,
          JSON.stringify(finalOptions), finalCorrectAnswer,
          optionImages ? JSON.stringify(optionImages) : null,
          displayOrder,
          marks || 1,
          negativeMarks ?? null,
          section || null,
          passage || null,
          passageGroupId || null
        ]
      : [
          id, examId, type, finalText, imageUrl || null, audioUrl || null, modelAnswer || null, finalDuration,
          JSON.stringify(finalOptions), finalCorrectAnswer,
          optionImages ? JSON.stringify(optionImages) : null,
          displayOrder,
          marks || 1,
          section || null,
          passage || null,
          passageGroupId || null
        ];

    await pool.execute(insertQuery, insertValues);
    clearExamCache(examId);

    res.json({
      success: true,
      data: {
        id, examId, type, text: finalText, imageUrl, audioUrl, modelAnswer, maxDuration: finalDuration,
        options: finalOptions, correctAnswer: finalCorrectAnswer, optionImages, marks, negativeMarks,
        section, passage, passageGroupId
      },
      message: 'Question added successfully'
    });
  } catch (error) {
    console.error('Add question error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// UPDATE QUESTION
// ============================================================
router.put('/:examId/questions/:questionId', async (req, res) => {
  try {
    await ensureQuestionColumns();
    const { examId, questionId } = req.params;
    const {
      type, text, imageUrl, options, correctAnswer, optionImages,
      marks, negativeMarks, section, passage, passageGroupId,
      audioUrl, modelAnswer, maxDuration
    } = req.body;

    const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(type);

    if (!type) {
      return res.status(400).json({ error: 'Question type is required' });
    }

    if (!isAudioType && (!text || !options || correctAnswer === undefined)) {
      return res.status(400).json({ error: 'Required fields missing for objective question' });
    }

    if (isAudioType && !text && !audioUrl) {
      return res.status(400).json({ error: 'Question prompt text or audio is required' });
    }

    const finalOptions = Array.isArray(options) ? options : [];
    const finalCorrectAnswer = correctAnswer !== undefined && correctAnswer !== null ? Number(correctAnswer) : 0;
    const finalDuration = maxDuration ? parseInt(maxDuration, 10) : 60;
    const finalText = text ? text.trim() : (isAudioType ? '(Listen to audio prompt)' : '');

    const canStoreQuestionNegativeMarks = await supportsQuestionNegativeMarks();

    const updateQuery = canStoreQuestionNegativeMarks
      ? `UPDATE questions SET
          type = ?, text = ?, image_url = ?, audio_url = ?, model_answer = ?, max_duration = ?,
          options = ?, correct_answer = ?, option_images = ?, marks = ?, negative_marks = ?,
          section = ?, passage = ?, passage_group_id = ?, updated_at = NOW()
        WHERE id = ? AND exam_id = ?`
      : `UPDATE questions SET
          type = ?, text = ?, image_url = ?, audio_url = ?, model_answer = ?, max_duration = ?,
          options = ?, correct_answer = ?, option_images = ?, marks = ?,
          section = ?, passage = ?, passage_group_id = ?, updated_at = NOW()
        WHERE id = ? AND exam_id = ?`;

    const updateValues = canStoreQuestionNegativeMarks
      ? [
          type, finalText, imageUrl || null, audioUrl || null, modelAnswer || null, finalDuration,
          JSON.stringify(finalOptions),
          finalCorrectAnswer, optionImages ? JSON.stringify(optionImages) : null,
          marks || 1, negativeMarks ?? null, section || null, passage || null, passageGroupId || null,
          questionId, examId
        ]
      : [
          type, finalText, imageUrl || null, audioUrl || null, modelAnswer || null, finalDuration,
          JSON.stringify(finalOptions),
          finalCorrectAnswer, optionImages ? JSON.stringify(optionImages) : null,
          marks || 1, section || null, passage || null, passageGroupId || null,
          questionId, examId
        ];

    await pool.execute(updateQuery, updateValues);
    clearExamCache(examId);

    res.json({
      success: true,
      message: 'Question updated successfully'
    });
  } catch (error) {
    console.error('Update question error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// DELETE QUESTION
// ============================================================
router.delete('/:examId/questions/:questionId', async (req, res) => {
  try {
    const { examId, questionId } = req.params;

    await pool.execute(
      'DELETE FROM questions WHERE id = ? AND exam_id = ?',
      [questionId, examId]
    );

    clearExamCache(examId);

    res.json({
      success: true,
      message: 'Question deleted successfully'
    });
  } catch (error) {
    console.error('Delete question error:', error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
