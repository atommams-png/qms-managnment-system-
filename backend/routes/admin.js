// ============================================================
// ADMIN ROUTES (Authentication)
// ============================================================

import express from 'express';
import pool from '../db.js';
import { generateUUID } from '../utils.js';
import { toUtcIsoString } from './attempts.js';

const router = express.Router();

// ============================================================
// LOGIN
// ============================================================
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const [rows] = await pool.execute(
      'SELECT id, username FROM admins WHERE username = ? AND password = ?',
      [username, password]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const admin = rows[0];
    res.json({
      success: true,
      data: {
        id: admin.id,
        username: admin.username
      },
      message: 'Login successful'
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET ADMIN PROFILE (if needed)
// ============================================================
router.get('/profile/:adminId', async (req, res) => {
  try {
    const { adminId } = req.params;

    const [rows] = await pool.execute(
      'SELECT id, username, created_at FROM admins WHERE id = ?',
      [adminId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Admin not found' });
    }

    res.json({
      success: true,
      data: rows[0]
    });
  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ============================================================
// GET COMPLETE ADMIN TRACKER DATA (Exams, Candidates, Attempts, Results)
// ============================================================
router.get('/tracker', async (req, res) => {
  try {
    const [examRows] = await pool.execute(`
      SELECT e.id, e.name, e.code, e.duration, e.marks_per_question, e.negative_marks,
             e.is_active, e.start_date_time, e.end_date_time, e.created_at,
             COALESCE(q.question_count, 0) AS question_count
      FROM exams e
      LEFT JOIN (
        SELECT exam_id, COUNT(*) AS question_count
        FROM questions
        GROUP BY exam_id
      ) q ON e.id = q.exam_id
      ORDER BY e.created_at DESC
    `);

    const [recordRows] = await pool.execute(`
      SELECT c.id AS candidate_id,
             c.exam_id,
             e.name AS exam_name,
             e.code AS exam_code,
             c.name AS candidate_name,
             c.email,
             c.phone,
             c.college,
             c.usn,
             c.department,
             c.section,
             c.registered_at,
             ea.id AS attempt_id,
             ea.started_at,
             ea.submitted_at,
             ea.is_submitted,
             ea.tab_switches,
             COALESCE(ea.device_name, c.device_name) AS device_name,
             COALESCE(ea.device_type, c.device_type) AS device_type,
             r.total_questions,
             r.correct_answers,
             r.wrong_answers,
             r.unanswered,
             r.total_marks,
             r.obtained_marks,
             r.percentage
      FROM candidates c
      JOIN exams e ON c.exam_id = e.id
      LEFT JOIN exam_attempts ea ON ea.candidate_id = c.id AND ea.exam_id = c.exam_id
      LEFT JOIN exam_results r ON r.attempt_id = ea.id
      ORDER BY COALESCE(ea.submitted_at, ea.started_at, c.registered_at) DESC
    `);

    const exams = examRows.map(e => ({
      id: e.id,
      name: e.name,
      code: e.code,
      duration: Number(e.duration) || 0,
      marksPerQuestion: Number(e.marks_per_question) || 1,
      negativeMarks: Number(e.negative_marks) || 0,
      isActive: Boolean(e.is_active),
      startDateTime: e.start_date_time,
      endDateTime: e.end_date_time,
      createdAt: toUtcIsoString(e.created_at) || e.created_at,
      questionCount: Number(e.question_count) || 0
    }));

    const records = recordRows.map(row => ({
      candidateId: row.candidate_id,
      examId: row.exam_id,
      examName: row.exam_name,
      examCode: row.exam_code,
      candidateName: row.candidate_name,
      email: row.email,
      phone: row.phone || '',
      college: row.college || '',
      usn: row.usn,
      department: row.department || '',
      section: row.section || '',
      registeredAt: toUtcIsoString(row.registered_at) || row.registered_at,
      attemptId: row.attempt_id || null,
      startedAt: row.started_at ? (toUtcIsoString(row.started_at) || row.started_at) : null,
      submittedAt: row.submitted_at ? (toUtcIsoString(row.submitted_at) || row.submitted_at) : null,
      isSubmitted: Boolean(row.is_submitted),
      tabSwitches: Number(row.tab_switches ?? 0),
      deviceName: row.device_name || '',
      deviceType: row.device_type || '',
      totalQuestions: row.total_questions !== null && row.total_questions !== undefined ? Number(row.total_questions) : null,
      correctAnswers: row.correct_answers !== null && row.correct_answers !== undefined ? Number(row.correct_answers) : null,
      wrongAnswers: row.wrong_answers !== null && row.wrong_answers !== undefined ? Number(row.wrong_answers) : null,
      unanswered: row.unanswered !== null && row.unanswered !== undefined ? Number(row.unanswered) : null,
      totalMarks: row.total_marks !== null && row.total_marks !== undefined ? Number(row.total_marks) : null,
      obtainedMarks: row.obtained_marks !== null && row.obtained_marks !== undefined ? Number(row.obtained_marks) : null,
      percentage: row.percentage !== null && row.percentage !== undefined ? Number(row.percentage) : null
    }));

    res.json({
      success: true,
      data: {
        exams,
        records
      }
    });
  } catch (error) {
    console.error('Get admin tracker error:', error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
