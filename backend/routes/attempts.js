// ============================================================
// EXAM ATTEMPT ROUTES
// ============================================================

import express from 'express';
import pool from '../db.js';
import { generateUUID } from '../utils.js';
import { gradeCandidateAnswer } from '../utils/aiGrading.js';

const router = express.Router();
let hasQuestionNegativeMarksColumn;
let attemptColumnsEnsured = false;

async function ensureAttemptColumns() {
  if (attemptColumnsEnsured) return;

  try {
    const [rows] = await pool.execute(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'exam_attempts'`
    );

    const existingColumns = rows.map(r => r.COLUMN_NAME);

    if (!existingColumns.includes('device_type')) {
      await pool.execute(`
        ALTER TABLE exam_attempts
        ADD COLUMN device_type VARCHAR(50) DEFAULT NULL COMMENT 'mobile, desktop, tablet' AFTER exam_id,
        ADD COLUMN device_name VARCHAR(100) DEFAULT NULL COMMENT 'Detected Device Label' AFTER device_type,
        ADD COLUMN device_os VARCHAR(50) DEFAULT NULL COMMENT 'Android, iOS, Windows, macOS, Linux' AFTER device_name,
        ADD COLUMN is_desktop_mode BOOLEAN NOT NULL DEFAULT 0 COMMENT 'Whether student enabled desktop version' AFTER device_os,
        ADD COLUMN device_info JSON DEFAULT NULL COMMENT 'Hardware and browser telemetry' AFTER is_desktop_mode
      `);
    }

    if (!existingColumns.includes('updated_at')) {
      await pool.execute(`
        ALTER TABLE exam_attempts
        ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_submitted
      `);
    }

    // Ensure index on (exam_id, started_at) to avoid filesort on large base64 rows
    try {
      const [indexes] = await pool.query(
        "SHOW INDEX FROM exam_attempts WHERE Key_name = 'idx_ea_exam_started'"
      );
      if (indexes.length === 0) {
        await pool.query(
          'ALTER TABLE exam_attempts ADD INDEX idx_ea_exam_started (exam_id, started_at)'
        );
      }
    } catch (idxErr) {
      // Non-fatal if index exists or table locked
    }

    attemptColumnsEnsured = true;
  } catch (err) {
    console.error('Error ensuring attempt columns:', err);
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

const safeJsonParse = (value, fallback = []) => {
  if (value == null) return fallback;
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return fallback;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
};

/**
 * Parses a MySQL TIMESTAMP string (stored/returned in UTC via db.js `timezone: 'Z'`)
 * or an ISO-8601 timestamp into a Date without local timezone shifting.
 */
export const parseUtcTimestamp = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  if (!str) return null;
  const bareMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (bareMatch) {
    const frac = bareMatch[7] ? `.${bareMatch[7]}` : '';
    const d = new Date(`${bareMatch[1]}-${bareMatch[2]}-${bareMatch[3]}T${bareMatch[4]}:${bareMatch[5]}:${bareMatch[6]}${frac}Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
};

export const toUtcIsoString = (value) => {
  const d = parseUtcTimestamp(value);
  return d ? d.toISOString() : null;
};

/**
 * Parses a wall-clock exam schedule DATETIME ("YYYY-MM-DD HH:mm:ss") using
 * the caller's `tzOffsetMinutes` (from Date.prototype.getTimezoneOffset()) when available.
 */
export const parseExamScheduleDate = (value, tzOffsetMinutes) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  if (!str) return null;

  const parsedOffset = Number(tzOffsetMinutes);
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match && Number.isFinite(parsedOffset)) {
    const utcMs = Date.UTC(
      parseInt(match[1], 10),
      parseInt(match[2], 10) - 1,
      parseInt(match[3], 10),
      match[4] !== undefined ? parseInt(match[4], 10) : 0,
      match[5] !== undefined ? parseInt(match[5], 10) : 0,
      match[6] !== undefined ? parseInt(match[6], 10) : 0
    ) + parsedOffset * 60 * 1000;
    const d = new Date(utcMs);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
};

const normalizeAttemptTimestamps = (attempt) => ({
  ...attempt,
  started_at: toUtcIsoString(attempt.started_at) || attempt.started_at,
  submitted_at: attempt.submitted_at ? (toUtcIsoString(attempt.submitted_at) || attempt.submitted_at) : null,
  updated_at: attempt.updated_at ? (toUtcIsoString(attempt.updated_at) || attempt.updated_at) : null
});

// ============================================================
// START OR RESUME EXAM ATTEMPT
// ============================================================
router.post('/', async (req, res) => {
  try {
    await ensureAttemptColumns();

    const {
      candidateId,
      examId,
      deviceType,
      deviceName,
      deviceOs,
      isDesktopMode,
      deviceInfo
    } = req.body;

    if (!candidateId || !examId) {
      return res.status(400).json({ error: 'Candidate ID and Exam ID required' });
    }

    const deviceInfoJson = deviceInfo ? (typeof deviceInfo === 'string' ? deviceInfo : JSON.stringify(deviceInfo)) : null;

    // Check if already attempted
    const [existing] = await pool.execute(
      'SELECT * FROM exam_attempts WHERE candidate_id = ? AND exam_id = ?',
      [candidateId, examId]
    );

    if (existing.length > 0) {
      const attempt = existing[0];
      if (attempt.is_submitted) {
        return res.status(400).json({ error: 'Candidate has already submitted this exam' });
      }

      // If device info provided on resume, update it
      if (deviceType || deviceName || deviceOs) {
        try {
          await pool.execute(
            `UPDATE exam_attempts
             SET device_type = COALESCE(?, device_type),
                 device_name = COALESCE(?, device_name),
                 device_os = COALESCE(?, device_os),
                 is_desktop_mode = COALESCE(?, is_desktop_mode),
                 device_info = COALESCE(?, device_info)
             WHERE id = ?`,
            [
              deviceType || null,
              deviceName || null,
              deviceOs || null,
              isDesktopMode !== undefined ? (isDesktopMode ? 1 : 0) : null,
              deviceInfoJson,
              attempt.id
            ]
          );
        } catch (e) {
          console.error('Error updating resumed attempt device info:', e);
        }
      }

      // If not submitted, allow resuming without losing access
      attempt.answers = safeJsonParse(attempt.answers, []);
      return res.json({
        success: true,
        resumed: true,
        data: {
          id: attempt.id,
          candidateId: attempt.candidate_id,
          examId: attempt.exam_id,
          answers: attempt.answers,
          tabSwitches: attempt.tab_switches,
          isSubmitted: false,
          startedAt: toUtcIsoString(attempt.started_at) || attempt.started_at,
          updatedAt: attempt.updated_at ? (toUtcIsoString(attempt.updated_at) || attempt.updated_at) : null,
          deviceType: attempt.device_type || deviceType,
          deviceName: attempt.device_name || deviceName,
          deviceOs: attempt.device_os || deviceOs,
          isDesktopMode: Boolean(attempt.is_desktop_mode ?? isDesktopMode),
          deviceInfo: safeJsonParse(attempt.device_info, deviceInfo)
        },
        message: 'Exam attempt resumed'
      });
    }

    const id = generateUUID();

    await pool.execute(
      `INSERT INTO exam_attempts (
        id, candidate_id, exam_id, device_type, device_name, device_os,
        is_desktop_mode, device_info, answers, tab_switches, is_submitted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, 0)`,
      [
        id,
        candidateId,
        examId,
        deviceType || null,
        deviceName || null,
        deviceOs || null,
        isDesktopMode ? 1 : 0,
        deviceInfoJson
      ]
    );

    res.json({
      success: true,
      data: {
        id,
        candidateId,
        examId,
        answers: [],
        tabSwitches: 0,
        isSubmitted: false,
        startedAt: new Date().toISOString(),
        deviceType,
        deviceName,
        deviceOs,
        isDesktopMode: Boolean(isDesktopMode),
        deviceInfo
      },
      message: 'Exam attempt started'
    });
  } catch (error) {
    console.error('Start attempt error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET ATTEMPT
// ============================================================
router.get('/:id', async (req, res) => {
  try {
    await ensureAttemptColumns();
    const { id } = req.params;

    const [attempts] = await pool.execute(
      'SELECT * FROM exam_attempts WHERE id = ?',
      [id]
    );

    if (attempts.length === 0) {
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const attempt = normalizeAttemptTimestamps(attempts[0]);
    attempt.answers = safeJsonParse(attempt.answers, []);
    attempt.device_info = safeJsonParse(attempt.device_info, null);

    res.json({
      success: true,
      data: attempt
    });
  } catch (error) {
    console.error('Get attempt error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// UPDATE ATTEMPT (save answers)
// ============================================================
router.put('/:id', async (req, res) => {
  try {
    await ensureAttemptColumns();
    const { id } = req.params;
    const { answers, tabSwitches, deviceType, deviceName, deviceOs, isDesktopMode, deviceInfo } = req.body;

    if (!Array.isArray(answers)) {
      return res.status(400).json({ error: 'Answers must be an array' });
    }

    const updateParts = ['answers = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const values = [JSON.stringify(answers)];

    if (tabSwitches !== undefined) {
      updateParts.push('tab_switches = ?');
      values.push(tabSwitches);
    }

    if (deviceType !== undefined) {
      updateParts.push('device_type = ?');
      values.push(deviceType);
    }

    if (deviceName !== undefined) {
      updateParts.push('device_name = ?');
      values.push(deviceName);
    }

    if (deviceOs !== undefined) {
      updateParts.push('device_os = ?');
      values.push(deviceOs);
    }

    if (isDesktopMode !== undefined) {
      updateParts.push('is_desktop_mode = ?');
      values.push(isDesktopMode ? 1 : 0);
    }

    if (deviceInfo !== undefined) {
      updateParts.push('device_info = ?');
      values.push(typeof deviceInfo === 'string' ? deviceInfo : JSON.stringify(deviceInfo));
    }

    values.push(id);

    const query = `UPDATE exam_attempts SET ${updateParts.join(', ')} WHERE id = ?`;
    await pool.execute(query, values);

    res.json({
      success: true,
      message: 'Answers saved'
    });
  } catch (error) {
    console.error('Update attempt error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// SUBMIT EXAM ATTEMPT (Transactional & Idempotent for high concurrency)
// ============================================================
router.post('/:id/submit', async (req, res) => {
  let connection;
  try {
    await ensureAttemptColumns();
    const { id } = req.params;
    const { answers, tabSwitches, deviceType, deviceName, deviceOs, isDesktopMode, deviceInfo } = req.body;

    if (!Array.isArray(answers)) {
      return res.status(400).json({ error: 'Answers must be an array' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Check if already submitted and result exists (idempotency guard)
    const [existingResults] = await connection.execute(
      'SELECT * FROM exam_results WHERE attempt_id = ?',
      [id]
    );

    if (existingResults.length > 0) {
      await connection.commit();
      const r = existingResults[0];
      return res.json({
        success: true,
        data: {
          attemptId: id,
          totalQuestions: r.total_questions,
          correctAnswers: r.correct_answers,
          wrongAnswers: r.wrong_answers,
          unanswered: r.unanswered,
          totalMarks: Number(r.total_marks),
          obtainedMarks: Number(r.obtained_marks),
          percentage: Number(r.percentage)
        },
        message: 'Exam already submitted'
      });
    }

    // Lock attempt row for atomic submission
    const [attempts] = await connection.execute(
      'SELECT * FROM exam_attempts WHERE id = ? FOR UPDATE',
      [id]
    );

    if (attempts.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const attempt = attempts[0];

    // Get exam settings
    const [exams] = await connection.execute(
      'SELECT marks_per_question, negative_marks FROM exams WHERE id = ?',
      [attempt.exam_id]
    );

    const examSettings = exams[0] || {};
    const defaultMarks = Number(examSettings.marks_per_question ?? 1) || 1;
    const defaultNegativeMarks = Number(examSettings.negative_marks ?? 0) || 0;

    const [questions] = await connection.execute(
      'SELECT id, type, text, model_answer, marks, negative_marks, correct_answer FROM questions WHERE exam_id = ?',
      [attempt.exam_id]
    );

    let correct = 0, wrong = 0, unanswered = 0;
    let totalMarks = 0;
    let obtainedMarks = 0;

    for (const question of questions) {
      const questionMarks = Number(question.marks ?? defaultMarks) || defaultMarks;
      const questionNegativeMarks = question.negative_marks === null || question.negative_marks === undefined
        ? defaultNegativeMarks
        : Number(question.negative_marks) || 0;

      totalMarks += questionMarks;

      let answer = answers.find(a => a.questionId === question.id);
      const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(question.type);

      if (isAudioType) {
        const hasSpoken = Boolean(answer?.audioAnswer && String(answer.audioAnswer).trim());
        const hasWritten = Boolean(answer?.textAnswer && String(answer.textAnswer).trim());

        if (!answer || (!hasSpoken && !hasWritten)) {
          unanswered++;
        } else {
          // If answer does not already have an evaluated score, grade it
          if (!answer.evaluation || answer.evaluation.evaluationStatus === 'pending') {
            try {
              const evalRes = await gradeCandidateAnswer({
                questionType: question.type,
                questionText: question.text,
                modelAnswer: question.model_answer,
                maxMarks: questionMarks,
                audioAnswer: answer.audioAnswer,
                textAnswer: answer.textAnswer
              });
              answer.evaluation = evalRes;
            } catch (evalErr) {
              console.warn('[Attempts Submit] AI Grading failed for question', question.id, evalErr.message);
            }
          }

          const evalStatus = answer.evaluation?.evaluationStatus;
          if (evalStatus === 'evaluated' || evalStatus === 'manual') {
            const qScore = answer.evaluation?.score !== undefined ? Number(answer.evaluation.score) : 0;
            obtainedMarks += qScore;
            if (qScore >= questionMarks * 0.5) {
              correct++;
            } else {
              wrong++;
            }
          } else {
            unanswered++;
          }
        }
      } else {
        if (!answer || answer.selectedAnswer === null || answer.selectedAnswer === undefined) {
          unanswered++;
        } else if (Number(answer.selectedAnswer) === Number(question.correct_answer)) {
          correct++;
          obtainedMarks += questionMarks;
        } else {
          wrong++;
          obtainedMarks -= questionNegativeMarks;
        }
      }
    }

    obtainedMarks = Math.max(0, Math.round(obtainedMarks * 10) / 10);
    const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

    // Update attempt status with evaluated answers
    const updateParts = ['is_submitted = 1', 'submitted_at = NOW()', 'answers = ?'];
    const values = [JSON.stringify(answers)];

    if (tabSwitches !== undefined) {
      updateParts.push('tab_switches = ?');
      values.push(tabSwitches);
    }

    if (deviceType !== undefined) {
      updateParts.push('device_type = ?');
      values.push(deviceType);
    }

    if (deviceName !== undefined) {
      updateParts.push('device_name = ?');
      values.push(deviceName);
    }

    if (deviceOs !== undefined) {
      updateParts.push('device_os = ?');
      values.push(deviceOs);
    }

    if (isDesktopMode !== undefined) {
      updateParts.push('is_desktop_mode = ?');
      values.push(isDesktopMode ? 1 : 0);
    }

    if (deviceInfo !== undefined) {
      updateParts.push('device_info = ?');
      values.push(typeof deviceInfo === 'string' ? deviceInfo : JSON.stringify(deviceInfo));
    }

    values.push(id);

    const query = `UPDATE exam_attempts SET ${updateParts.join(', ')} WHERE id = ?`;
    await connection.execute(query, values);

    // Save result atomically
    const resultId = generateUUID();
    await connection.execute(
      `INSERT INTO exam_results (
        id, attempt_id, candidate_id, exam_id, total_questions,
        correct_answers, wrong_answers, unanswered, total_marks,
        obtained_marks, percentage
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        total_questions = VALUES(total_questions),
        correct_answers = VALUES(correct_answers),
        wrong_answers = VALUES(wrong_answers),
        unanswered = VALUES(unanswered),
        total_marks = VALUES(total_marks),
        obtained_marks = VALUES(obtained_marks),
        percentage = VALUES(percentage)`,
      [
        resultId, id, attempt.candidate_id, attempt.exam_id,
        questions.length, correct, wrong, unanswered,
        totalMarks, obtainedMarks, percentage
      ]
    );

    await connection.commit();

    res.json({
      success: true,
      data: {
        attemptId: id,
        totalQuestions: questions.length,
        correctAnswers: correct,
        wrongAnswers: wrong,
        unanswered,
        totalMarks,
        obtainedMarks,
        percentage
      },
      message: 'Exam submitted and result calculated'
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch {}
    }
    console.error('Submit attempt error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// ============================================================
// AUTO-SUBMIT EXPIRED ATTEMPTS (For expired exam schedule or elapsed duration)
// ============================================================
export async function autoSubmitExpiredAttempts(examId, tzOffsetMinutes) {
  if (!examId) return { submittedCount: 0 };
  let connection;
  try {
    await ensureAttemptColumns();

    // 1. Fetch exam details
    const [exams] = await pool.execute(
      `SELECT id, duration, start_date_time, end_date_time, marks_per_question, negative_marks 
       FROM exams WHERE id = ?`,
      [examId]
    );

    if (exams.length === 0) return { submittedCount: 0 };
    const exam = exams[0];

    const now = new Date();
    const examEndDate = exam.end_date_time
      ? parseExamScheduleDate(exam.end_date_time, tzOffsetMinutes)
      : null;
    const isExamWindowExpired = Boolean(examEndDate && now > examEndDate);
    const durationMins = Number(exam.duration) || 0;

    // 2. Fetch unsubmitted attempts for this exam
    const [unsubmittedAttempts] = await pool.execute(
      `SELECT * FROM exam_attempts WHERE exam_id = ? AND is_submitted = 0`,
      [examId]
    );

    if (unsubmittedAttempts.length === 0) return { submittedCount: 0 };

    // 3. Filter attempts that should be auto-submitted:
    // Either overall exam window has expired, OR (started_at + duration + 1 min grace buffer) < now
    const expiredAttempts = unsubmittedAttempts.filter(attempt => {
      if (isExamWindowExpired) return true;
      if (durationMins > 0 && attempt.started_at) {
        const startedDate = parseUtcTimestamp(attempt.started_at);
        const startedTime = startedDate ? startedDate.getTime() : NaN;
        if (!isNaN(startedTime)) {
          const expiryTime = startedTime + (durationMins * 60 * 1000) + 60000;
          if (now.getTime() > expiryTime) return true;
        }
      }
      return false;
    });

    if (expiredAttempts.length === 0) return { submittedCount: 0 };

    // 4. Fetch questions for grading
    const [questions] = await pool.execute(
      'SELECT id, type, text, model_answer, marks, negative_marks, correct_answer FROM questions WHERE exam_id = ?',
      [examId]
    );
    const defaultMarks = Number(exam.marks_per_question ?? 1) || 1;
    const defaultNegativeMarks = Number(exam.negative_marks ?? 0) || 0;

    let submittedCount = 0;

    for (const attempt of expiredAttempts) {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      try {
        const answers = safeJsonParse(attempt.answers, []);

        let correct = 0, wrong = 0, unanswered = 0;
        let totalMarks = 0;
        let obtainedMarks = 0;

        for (const question of questions) {
          const qMarks = Number(question.marks ?? defaultMarks) || defaultMarks;
          const qNegMarks = question.negative_marks === null || question.negative_marks === undefined
            ? defaultNegativeMarks
            : Number(question.negative_marks) || 0;

          totalMarks += qMarks;

          const ans = answers.find(a => a.questionId === question.id);
          const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(question.type);

          if (isAudioType) {
            const hasSpoken = Boolean(ans?.audioAnswer && String(ans.audioAnswer).trim());
            const hasWritten = Boolean(ans?.textAnswer && String(ans.textAnswer).trim());

            if (!ans || (!hasSpoken && !hasWritten)) {
              unanswered++;
            } else {
              if (!ans.evaluation || ans.evaluation.evaluationStatus === 'pending') {
                try {
                  const evalRes = await gradeCandidateAnswer({
                    questionType: question.type,
                    questionText: question.text,
                    modelAnswer: question.model_answer,
                    maxMarks: qMarks,
                    audioAnswer: ans.audioAnswer,
                    textAnswer: ans.textAnswer
                  });
                  ans.evaluation = evalRes;
                } catch (evalErr) {
                  console.warn('[Auto-submit] AI Grading failed for question', question.id, evalErr.message);
                }
              }

              const evalStatus = ans.evaluation?.evaluationStatus;
              if (evalStatus === 'evaluated' || evalStatus === 'manual') {
                const qScore = ans.evaluation?.score !== undefined ? Number(ans.evaluation.score) : 0;
                obtainedMarks += qScore;
                if (qScore >= qMarks * 0.5) {
                  correct++;
                } else {
                  wrong++;
                }
              } else {
                unanswered++;
              }
            }
          } else {
            if (!ans || ans.selectedAnswer === null || ans.selectedAnswer === undefined) {
              unanswered++;
            } else if (Number(ans.selectedAnswer) === Number(question.correct_answer)) {
              correct++;
              obtainedMarks += qMarks;
            } else {
              wrong++;
              obtainedMarks -= qNegMarks;
            }
          }
        }

        obtainedMarks = Math.max(0, Math.round(obtainedMarks * 10) / 10);
        const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

        // Calculate appropriate submitted_at timestamp (stored in UTC for db.js timezone: 'Z')
        let submittedAt = now;
        if (examEndDate && examEndDate < now) {
          submittedAt = examEndDate;
        } else if (durationMins > 0 && attempt.started_at) {
          const startedDate = parseUtcTimestamp(attempt.started_at);
          if (startedDate) {
            const calculatedExpiry = new Date(startedDate.getTime() + durationMins * 60 * 1000);
            if (calculatedExpiry < now) submittedAt = calculatedExpiry;
          }
        }

        const pad = n => String(n).padStart(2, '0');
        const formattedSubmittedAt = `${submittedAt.getUTCFullYear()}-${pad(submittedAt.getUTCMonth() + 1)}-${pad(submittedAt.getUTCDate())} ${pad(submittedAt.getUTCHours())}:${pad(submittedAt.getUTCMinutes())}:${pad(submittedAt.getUTCSeconds())}`;

        // Update attempt
        await connection.execute(
          `UPDATE exam_attempts 
           SET is_submitted = 1, submitted_at = ?, answers = ? 
           WHERE id = ? AND is_submitted = 0`,
          [formattedSubmittedAt, JSON.stringify(answers), attempt.id]
        );

        // Upsert result
        const resultId = generateUUID();
        await connection.execute(
          `INSERT INTO exam_results (
            id, attempt_id, candidate_id, exam_id, total_questions,
            correct_answers, wrong_answers, unanswered, total_marks,
            obtained_marks, percentage
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            total_questions = VALUES(total_questions),
            correct_answers = VALUES(correct_answers),
            wrong_answers = VALUES(wrong_answers),
            unanswered = VALUES(unanswered),
            total_marks = VALUES(total_marks),
            obtained_marks = VALUES(obtained_marks),
            percentage = VALUES(percentage)`,
          [
            resultId, attempt.id, attempt.candidate_id, attempt.exam_id,
            questions.length, correct, wrong, unanswered,
            totalMarks, obtainedMarks, percentage
          ]
        );

        await connection.commit();
        submittedCount++;
      } catch (err) {
        if (connection) await connection.rollback();
        console.error(`Error auto-submitting attempt ${attempt.id}:`, err);
      } finally {
        if (connection) connection.release();
        connection = null;
      }
    }

    return { submittedCount };
  } catch (err) {
    console.error('Error in autoSubmitExpiredAttempts:', err);
    return { submittedCount: 0, error: err.message };
  }
}

// ============================================================
// TRIGGER AUTO-SUBMIT FOR EXPIRED ATTEMPTS
// ============================================================
router.post('/exam/:examId/auto-submit-expired', async (req, res) => {
  try {
    const { examId } = req.params;
    const tzOffset = req.body?.tzOffset ?? req.query?.tzOffset;
    const result = await autoSubmitExpiredAttempts(examId, tzOffset);
    res.json({
      success: true,
      data: result,
      message: `Auto-submitted ${result.submittedCount} expired attempts`
    });
  } catch (error) {
    console.error('Auto-submit expired error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET ATTEMPTS FOR EXAM
// ============================================================
router.get('/exam/:examId', async (req, res) => {
  let connection;
  try {
    await ensureAttemptColumns();
    const { examId } = req.params;
    const tzOffset = req.query?.tzOffset;

    // Automatically auto-submit any expired attempts before returning
    await autoSubmitExpiredAttempts(examId, tzOffset);

    connection = await pool.getConnection();
    try {
      await connection.query('SET SESSION sort_buffer_size = 33554432');
    } catch {}

    const [attempts] = await connection.query(
      `SELECT ea.*, c.name, c.usn, c.email, c.department, c.college, c.section,
              c.device_name as candidate_device_name,
              c.device_type as candidate_device_type,
              c.device_os as candidate_device_os,
              c.is_desktop_mode as candidate_is_desktop_mode,
              c.device_info as candidate_device_info
       FROM exam_attempts ea
       JOIN candidates c ON ea.candidate_id = c.id
       WHERE ea.exam_id = ?
       ORDER BY ea.started_at DESC`,
      [examId]
    );

    res.json({
      success: true,
      data: attempts.map(normalizeAttemptTimestamps)
    });
  } catch (error) {
    console.error('Get attempts error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// ============================================================
// TRIGGER AI GRADING FOR ATTEMPT
// ============================================================
router.post('/:id/grade-ai', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [attempts] = await connection.execute(
      'SELECT * FROM exam_attempts WHERE id = ? FOR UPDATE',
      [id]
    );

    if (attempts.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const attempt = attempts[0];
    const answers = safeJsonParse(attempt.answers, []);

    const [exams] = await connection.execute(
      'SELECT marks_per_question, negative_marks FROM exams WHERE id = ?',
      [attempt.exam_id]
    );
    const examSettings = exams[0] || {};
    const defaultMarks = Number(examSettings.marks_per_question ?? 1) || 1;
    const defaultNegativeMarks = Number(examSettings.negative_marks ?? 0) || 0;

    const [questions] = await connection.execute(
      'SELECT id, type, text, model_answer, marks, negative_marks, correct_answer FROM questions WHERE exam_id = ?',
      [attempt.exam_id]
    );

    let correct = 0, wrong = 0, unanswered = 0;
    let totalMarks = 0;
    let obtainedMarks = 0;
    let evaluatedCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    let lastAiError = null;

    for (const question of questions) {
      const questionMarks = Number(question.marks ?? defaultMarks) || defaultMarks;
      const questionNegativeMarks = question.negative_marks === null || question.negative_marks === undefined
        ? defaultNegativeMarks
        : Number(question.negative_marks) || 0;

      totalMarks += questionMarks;

      let answer = answers.find(a => a.questionId === question.id);
      const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(question.type);

      if (isAudioType) {
        const hasSpoken = Boolean(answer?.audioAnswer && String(answer.audioAnswer).trim());
        const hasWritten = Boolean(answer?.textAnswer && String(answer.textAnswer).trim());

        if (!answer || (!hasSpoken && !hasWritten)) {
          unanswered++;
          skippedCount++;
        } else {
          let evalRes = answer.evaluation;
          if (evalRes?.evaluationStatus !== 'manual') {
            evalRes = await gradeCandidateAnswer({
              questionType: question.type,
              questionText: question.text,
              modelAnswer: question.model_answer,
              maxMarks: questionMarks,
              audioAnswer: answer.audioAnswer,
              textAnswer: answer.textAnswer
            });
            answer.evaluation = evalRes;
          }

          const evalStatus = evalRes?.evaluationStatus;
          if (evalStatus === 'evaluated' || evalStatus === 'manual') {
            evaluatedCount++;
            const qScore = Number(evalRes.score) || 0;
            obtainedMarks += qScore;
            if (qScore >= questionMarks * 0.5) {
              correct++;
            } else {
              wrong++;
            }
          } else if (evalStatus === 'failed') {
            failedCount++;
            unanswered++;
            lastAiError = evalRes?.feedback || 'AI evaluation failed';
          } else {
            pendingCount++;
            unanswered++;
            lastAiError = evalRes?.feedback || 'GEMINI_API_KEY not configured';
          }
        }
      } else {
        if (!answer || answer.selectedAnswer === null || answer.selectedAnswer === undefined) {
          unanswered++;
        } else if (Number(answer.selectedAnswer) === Number(question.correct_answer)) {
          correct++;
          obtainedMarks += questionMarks;
        } else {
          wrong++;
          obtainedMarks -= questionNegativeMarks;
        }
      }
    }

    obtainedMarks = Math.max(0, Math.round(obtainedMarks * 10) / 10);
    const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

    await connection.execute(
      'UPDATE exam_attempts SET answers = ? WHERE id = ?',
      [JSON.stringify(answers), id]
    );

    const resultId = generateUUID();
    await connection.execute(
      `INSERT INTO exam_results (
        id, attempt_id, candidate_id, exam_id, total_questions,
        correct_answers, wrong_answers, unanswered, total_marks,
        obtained_marks, percentage
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        total_questions = VALUES(total_questions),
        correct_answers = VALUES(correct_answers),
        wrong_answers = VALUES(wrong_answers),
        unanswered = VALUES(unanswered),
        total_marks = VALUES(total_marks),
        obtained_marks = VALUES(obtained_marks),
        percentage = VALUES(percentage)`,
      [
        resultId, id, attempt.candidate_id, attempt.exam_id,
        questions.length, correct, wrong, unanswered,
        totalMarks, obtainedMarks, percentage
      ]
    );

    await connection.commit();

    const statusMessage =
      pendingCount > 0 && evaluatedCount === 0
        ? 'AI grading pending: GEMINI_API_KEY is not configured in backend environment.'
        : failedCount > 0 && evaluatedCount === 0
        ? `AI grading failed: ${lastAiError || 'Gemini API request failed'}`
        : failedCount > 0 || pendingCount > 0
        ? `Partially graded (${evaluatedCount} evaluated, ${failedCount} failed, ${pendingCount} pending).`
        : evaluatedCount === 0 && skippedCount > 0
        ? 'No submitted voice or text responses found to grade.'
        : 'AI grading completed successfully';

    res.json({
      success: true,
      data: {
        attemptId: id,
        totalQuestions: questions.length,
        correctAnswers: correct,
        wrongAnswers: wrong,
        unanswered,
        totalMarks,
        obtainedMarks,
        percentage,
        answers,
        gradingSummary: {
          evaluatedCount,
          pendingCount,
          failedCount,
          skippedCount,
          lastError: lastAiError
        }
      },
      message: statusMessage
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('Trigger AI grading error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// ============================================================
// MANUAL OVERRIDE QUESTION SCORE FOR ATTEMPT
// ============================================================
router.post('/:id/override-score', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;
    const { questionId, score, feedback } = req.body;

    if (!questionId || score === undefined) {
      return res.status(400).json({ error: 'Question ID and score are required' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [attempts] = await connection.execute(
      'SELECT * FROM exam_attempts WHERE id = ? FOR UPDATE',
      [id]
    );

    if (attempts.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const attempt = attempts[0];
    const answers = safeJsonParse(attempt.answers, []);

    const [questions] = await connection.execute(
      'SELECT id, type, marks, negative_marks, correct_answer FROM questions WHERE exam_id = ?',
      [attempt.exam_id]
    );

    const [exams] = await connection.execute(
      'SELECT marks_per_question, negative_marks FROM exams WHERE id = ?',
      [attempt.exam_id]
    );
    const examSettings = exams[0] || {};
    const defaultMarks = Number(examSettings.marks_per_question ?? 1) || 1;
    const defaultNegativeMarks = Number(examSettings.negative_marks ?? 0) || 0;

    let targetAnswer = answers.find(a => a.questionId === questionId);
    if (!targetAnswer) {
      targetAnswer = { questionId, selectedAnswer: 0 };
      answers.push(targetAnswer);
    }

    const targetQuestion = questions.find(q => q.id === questionId);
    const qMaxMarks = targetQuestion ? Number(targetQuestion.marks || defaultMarks) : 1;
    const finalScore = Math.max(0, Math.min(qMaxMarks, Number(score) || 0));

    targetAnswer.evaluation = {
      score: finalScore,
      maxMarks: qMaxMarks,
      percentage: Math.round((finalScore / qMaxMarks) * 100),
      transcript: targetAnswer.evaluation?.transcript || '',
      feedback: feedback || targetAnswer.evaluation?.feedback || 'Score manually overridden by instructor.',
      evaluationStatus: 'manual',
      evaluatedAt: new Date().toISOString()
    };

    let correct = 0, wrong = 0, unanswered = 0;
    let totalMarks = 0;
    let obtainedMarks = 0;

    for (const q of questions) {
      const qMarks = Number(q.marks ?? defaultMarks) || defaultMarks;
      const qNegMarks = q.negative_marks === null || q.negative_marks === undefined
        ? defaultNegativeMarks
        : Number(q.negative_marks) || 0;

      totalMarks += qMarks;

      const a = answers.find(ans => ans.questionId === q.id);
      const isAudioType = ['text-audio', 'audio-text', 'audio-audio'].includes(q.type);

      if (isAudioType) {
        if (!a || (!a.audioAnswer && !a.textAnswer && !a.evaluation)) {
          unanswered++;
        } else {
          const s = a.evaluation?.score !== undefined ? Number(a.evaluation.score) : 0;
          obtainedMarks += s;
          if (s >= qMarks * 0.5) correct++;
          else wrong++;
        }
      } else {
        if (!a || a.selectedAnswer === null || a.selectedAnswer === undefined) {
          unanswered++;
        } else if (Number(a.selectedAnswer) === Number(q.correct_answer)) {
          correct++;
          obtainedMarks += qMarks;
        } else {
          wrong++;
          obtainedMarks -= qNegMarks;
        }
      }
    }

    obtainedMarks = Math.max(0, Math.round(obtainedMarks * 10) / 10);
    const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

    await connection.execute(
      'UPDATE exam_attempts SET answers = ? WHERE id = ?',
      [JSON.stringify(answers), id]
    );

    const resultId = generateUUID();
    await connection.execute(
      `INSERT INTO exam_results (
        id, attempt_id, candidate_id, exam_id, total_questions,
        correct_answers, wrong_answers, unanswered, total_marks,
        obtained_marks, percentage
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        total_questions = VALUES(total_questions),
        correct_answers = VALUES(correct_answers),
        wrong_answers = VALUES(wrong_answers),
        unanswered = VALUES(unanswered),
        total_marks = VALUES(total_marks),
        obtained_marks = VALUES(obtained_marks),
        percentage = VALUES(percentage)`,
      [
        resultId, id, attempt.candidate_id, attempt.exam_id,
        questions.length, correct, wrong, unanswered,
        totalMarks, obtainedMarks, percentage
      ]
    );

    await connection.commit();

    res.json({
      success: true,
      data: {
        attemptId: id,
        totalMarks,
        obtainedMarks,
        percentage,
        answers
      },
      message: 'Score updated successfully'
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('Manual score override error:', error);
    res.status(500).json({ error: error.message });
  } finally {
    if (connection) connection.release();
  }
});

export default router;
