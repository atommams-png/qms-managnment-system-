// ============================================================
// AI GRADING UTILITY (Google Gemini Multimodal API)
// ============================================================

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

/**
 * Extracts pure base64 data and mimeType from a data URI or raw base64 string
 */
function parseAudioData(audioString) {
  if (!audioString || typeof audioString !== 'string') {
    return null;
  }

  // Handle data URI e.g. "data:audio/webm;codecs=opus;base64,GkXfo..." or "data:audio/wav;base64,..."
  const commaIdx = audioString.indexOf(',');
  if (commaIdx !== -1 && audioString.startsWith('data:')) {
    const meta = audioString.slice(0, commaIdx).toLowerCase();
    const pureBase64 = audioString.slice(commaIdx + 1).trim();

    let mimeType = 'audio/webm';
    if (meta.includes('wav')) mimeType = 'audio/wav';
    else if (meta.includes('mp3') || meta.includes('mpeg')) mimeType = 'audio/mp3';
    else if (meta.includes('ogg')) mimeType = 'audio/ogg';
    else if (meta.includes('m4a') || meta.includes('mp4') || meta.includes('aac')) mimeType = 'audio/mp4';
    else if (meta.includes('webm')) mimeType = 'audio/webm';

    return {
      mimeType,
      data: pureBase64
    };
  }

  // If already pure base64
  return {
    mimeType: 'audio/webm',
    data: audioString.trim()
  };
}

/**
 * Call Gemini REST API to evaluate an audio or text answer
 */
export async function gradeCandidateAnswer({
  questionType,
  questionText,
  modelAnswer,
  maxMarks = 1,
  audioAnswer = null,
  textAnswer = null,
  apiKey = process.env.GEMINI_API_KEY
}) {
  const normalizedMaxMarks = Number(maxMarks) || 1;

  const normalizedApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';

  if (!normalizedApiKey) {
    console.warn('[AI Grading] GEMINI_API_KEY not configured. Marking evaluation as pending.');
    return {
      score: 0,
      maxMarks: normalizedMaxMarks,
      percentage: 0,
      transcript: audioAnswer ? '[Audio answer recorded - Pending AI evaluation]' : '',
      feedback: 'Evaluation pending. Configure GEMINI_API_KEY in backend/.env or production environment variables to enable automated grading.',
      evaluationStatus: 'pending',
      evaluatedAt: new Date().toISOString()
    };
  }

  const candidateModels = Array.from(new Set([
    process.env.GEMINI_MODEL?.trim(),
    'gemini-flash-lite-latest',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-flash-latest'
  ].filter(Boolean)));

  const isAudioResponse = questionType === 'text-audio' || questionType === 'audio-audio';
  const audioData = isAudioResponse ? parseAudioData(audioAnswer) : null;

  if (isAudioResponse && (!audioData || !audioData.data)) {
    return {
      score: 0,
      maxMarks: normalizedMaxMarks,
      percentage: 0,
      transcript: '[No voice recording submitted]',
      feedback: 'Candidate did not submit any audio recording.',
      evaluationStatus: 'evaluated',
      evaluatedAt: new Date().toISOString()
    };
  }

  if (!isAudioResponse && (!textAnswer || !textAnswer.trim())) {
    return {
      score: 0,
      maxMarks: normalizedMaxMarks,
      percentage: 0,
      transcript: '',
      feedback: 'Candidate left the text response empty.',
      evaluationStatus: 'evaluated',
      evaluatedAt: new Date().toISOString()
    };
  }

  try {
    const parts = [];

    if (isAudioResponse) {
      parts.push({
        inlineData: {
          mimeType: audioData.mimeType,
          data: audioData.data
        }
      });

      const prompt = `You are an expert academic examiner and speech-to-text transcriber.
Analyze the attached student voice recording for this examination question.

QUESTION / PROMPT:
${questionText || '(Prompt was provided in audio)'}

GRADING RUBRIC / MODEL ANSWER:
${modelAnswer || 'Evaluate overall accuracy, key concepts covered, clarity, and relevance to the question.'}

MAXIMUM MARKS ALLOCATED: ${normalizedMaxMarks}

INSTRUCTIONS:
1. TRANSCRIPTION:
   - Carefully listen to the audio recording and accurately transcribe the student's spoken words verbatim into "transcript".
   - If the audio is silent or unintelligible noise, record "[No clear speech detected in recording]".
2. EVALUATION & SCORING:
   - Evaluate whether the candidate's spoken answer addresses the question and covers the rubric criteria.
   - Award a fair numerical score between 0.0 and ${normalizedMaxMarks} (decimals allowed, e.g. 2.5, 3.0, 5.0).
   - Base the score on conceptual correctness and relevance. Do not penalize for minor accent or natural pauses.
3. CONSTRUCTIVE FEEDBACK:
   - Provide 1-3 sentences explaining why the score was awarded and what was good or missing.

Respond ONLY with this exact JSON format:
{
  "transcript": "Exact transcription of candidate speech",
  "score": number,
  "feedback": "Constructive feedback for candidate"
}`;

      parts.push({ text: prompt });
    } else {
      // Audio -> Text question
      const prompt = `You are a strict, objective academic examiner and grading assistant.
Evaluate this student's written response.

QUESTION / PROMPT:
${questionText || '(Prompt provided in audio)'}

CANDIDATE WRITTEN RESPONSE:
"${textAnswer}"

GRADING RUBRIC / MODEL ANSWER:
${modelAnswer || 'Evaluate overall accuracy, clarity, completeness, and relevance to the question.'}

MAXIMUM MARKS ALLOCATED: ${normalizedMaxMarks}

YOUR TASK:
1. Evaluate the candidate's written response against the rubric / model answer.
2. Award a fair numerical score between 0.0 and ${normalizedMaxMarks} (decimals allowed).
3. Provide concise, constructive feedback explaining why the score was awarded.

Respond ONLY with a JSON object adhering to this schema:
{
  "transcript": "",
  "score": number,
  "feedback": "Concise constructive feedback"
}`;

      parts.push({ text: prompt });
    }

    let response = null;
    let successfulModel = null;
    let lastError = null;

    for (const testModel of candidateModels) {
      try {
        const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/${testModel}:generateContent?key=${encodeURIComponent(normalizedApiKey)}`;
        const res = await fetch(testUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts
              }
            ],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json'
            }
          })
        });

        if (res.ok) {
          response = res;
          successfulModel = testModel;
          break;
        } else {
          const errBody = await res.text();
          console.warn(`[AI Grading] Model ${testModel} failed (${res.status}):`, errBody);
          lastError = `${res.status}: ${errBody}`;
          // If 404 NOT_FOUND, 503 UNAVAILABLE, or 429 RATE_LIMITED, continue trying next candidate model
          if (res.status === 404 || res.status === 503 || res.status === 429) {
            continue;
          } else {
            // For other errors (e.g. 400 or 403 quota), stop immediately
            break;
          }
        }
      } catch (reqErr) {
        lastError = reqErr.message;
        console.warn(`[AI Grading] Network error with ${testModel}:`, reqErr.message);
      }
    }

    if (!response || !response.ok) {
      console.error('[AI Grading] All Gemini models failed. Last error:', lastError);
      let conciseError = 'API request failed';
      if (lastError) {
        try {
          const colonIdx = String(lastError).indexOf(':');
          const statusPart = colonIdx > -1 ? String(lastError).slice(0, colonIdx).trim() : '';
          const bodyPart = colonIdx > -1 ? String(lastError).slice(colonIdx + 1).trim() : String(lastError);
          const parsedErr = JSON.parse(bodyPart);
          const apiMsg = parsedErr?.error?.message || bodyPart;
          conciseError = statusPart ? `HTTP ${statusPart}: ${apiMsg}` : apiMsg;
        } catch {
          conciseError = String(lastError).slice(0, 180);
        }
      }
      return {
        score: 0,
        maxMarks: normalizedMaxMarks,
        percentage: 0,
        transcript: isAudioResponse ? '[Speech recorded - Evaluation server busy]' : '',
        feedback: `AI evaluation error (${conciseError}). Instructor can review manually or re-trigger grading.`,
        evaluationStatus: 'failed',
        evaluatedAt: new Date().toISOString()
      };
    }

    const data = await response.json();
    const candidateContent = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!candidateContent) {
      throw new Error('No content returned from Gemini');
    }

    let parsedResult;
    try {
      parsedResult = JSON.parse(candidateContent);
    } catch {
      // If output had extra markdown backticks
      const cleanJson = candidateContent.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      parsedResult = JSON.parse(cleanJson);
    }

    const rawScore = Number(parsedResult.score);
    const score = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(normalizedMaxMarks, Math.round(rawScore * 10) / 10))
      : 0;

    const percentage = normalizedMaxMarks > 0 ? Math.round((score / normalizedMaxMarks) * 100) : 0;

    return {
      score,
      maxMarks: normalizedMaxMarks,
      percentage,
      transcript: parsedResult.transcript || (isAudioResponse ? '[Transcription unavailable]' : ''),
      feedback: parsedResult.feedback || 'Answer evaluated by AI grader.',
      evaluationStatus: 'evaluated',
      evaluatedAt: new Date().toISOString()
    };
  } catch (err) {
    console.error('[AI Grading] Exception during evaluation:', err.message);
    return {
      score: 0,
      maxMarks: normalizedMaxMarks,
      percentage: 0,
      transcript: isAudioResponse ? '[Speech recorded - Evaluation exception]' : '',
      feedback: `Evaluation failed: ${err.message}. Manual review available.`,
      evaluationStatus: 'failed',
      evaluatedAt: new Date().toISOString()
    };
  }
}
