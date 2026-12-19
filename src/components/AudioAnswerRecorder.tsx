import React, { useState, useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { Button } from '@/components/ui/button';
import { Mic, Square, Play, Pause, RotateCcw, CheckCircle2, AlertCircle, AlertTriangle, Settings2, Radio, Sparkles } from 'lucide-react';

export interface AudioAnswerRecorderHandle {
  isRecording: () => boolean;
  stopAndSave: () => Promise<{ audioBase64: string; durationSeconds: number } | null>;
}

interface AudioAnswerRecorderProps {
  maxDurationSeconds?: number;
  existingAudio?: string;
  onAnswer: (audioBase64: string, durationSeconds: number) => void;
  onClear: () => void;
  disabled?: boolean;
  maxAttempts?: number;
  attemptCount?: number;
  onAttemptStart?: (newCount: number) => void;
}

export const AudioAnswerRecorder = forwardRef<AudioAnswerRecorderHandle, AudioAnswerRecorderProps>(({
  maxDurationSeconds = 60,
  existingAudio,
  onAnswer,
  onClear,
  disabled = false,
  maxAttempts,
  attemptCount,
  onAttemptStart
}, ref) => {
  const [isRecording, setIsRecording] = useState(false);
  const [internalAttemptCount, setInternalAttemptCount] = useState(attemptCount ?? 0);
  const [timeLeft, setTimeLeft] = useState(maxDurationSeconds);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [freqBars, setFreqBars] = useState<number[]>(new Array(12).fill(0));
  const [hasDetectedAudio, setHasDetectedAudio] = useState(false);
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [isHardwareMuted, setIsHardwareMuted] = useState(false);

  // Available audio devices
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() => {
    return localStorage.getItem('preferred_mic_id') || '';
  });
  const [activeMicLabel, setActiveMicLabel] = useState<string>('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pendingSaveResolverRef = useRef<((val: { audioBase64: string; durationSeconds: number } | null) => void) | null>(null);
  const isRecordingRef = useRef(false);
  isRecordingRef.current = isRecording;

  useEffect(() => {
    setTimeLeft(maxDurationSeconds);
  }, [maxDurationSeconds]);

  useEffect(() => {
    if (attemptCount !== undefined) {
      setInternalAttemptCount(attemptCount);
    }
  }, [attemptCount]);

  const effectiveAttemptCount = attemptCount ?? internalAttemptCount;
  const attemptsRemaining = maxAttempts !== undefined ? Math.max(0, maxAttempts - effectiveAttemptCount) : undefined;
  const hasReachedAttemptLimit = Boolean(maxAttempts !== undefined && effectiveAttemptCount >= maxAttempts);

  // Load available microphone devices
  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter(d => d.kind === 'audioinput');
      setAudioDevices(mics);
    } catch (e) {
      console.warn('Could not enumerate audio devices:', e);
    }
  }, []);

  useEffect(() => {
    refreshDevices();
  }, [refreshDevices]);

  const cleanupAudio = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try { audioContextRef.current.close(); } catch {}
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try { track.stop(); } catch {}
      });
      streamRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try { mediaRecorderRef.current.stop(); } catch {}
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupAudio();
      if (pendingSaveResolverRef.current) {
        pendingSaveResolverRef.current(null);
        pendingSaveResolverRef.current = null;
      }
    };
  }, [cleanupAudio]);

  useEffect(() => {
    return () => {
      if (localBlobUrl) {
        URL.revokeObjectURL(localBlobUrl);
      }
    };
  }, [localBlobUrl]);

  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const startRecording = async (skipAttemptCount = false) => {
    if (disabled) return;
    if (!skipAttemptCount && maxAttempts !== undefined && effectiveAttemptCount >= maxAttempts) {
      setRecorderError(`Maximum ${maxAttempts} voice answer attempts reached.`);
      return;
    }
    try {
      setRecorderError(null);
      setAudioLevel(0);
      setFreqBars(new Array(12).fill(0));
      setHasDetectedAudio(false);

      cleanupAudio();

      let stream: MediaStream;
      try {
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true
        };
        if (selectedDeviceId && selectedDeviceId !== 'default') {
          audioConstraints.deviceId = { exact: selectedDeviceId };
        }

        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints
        });
      } catch (constraintErr) {
        console.warn('getUserMedia with constraints failed, trying basic audio: true', constraintErr);
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      streamRef.current = stream;

      const activeTrack = stream.getAudioTracks()[0];
      if (activeTrack) {
        activeTrack.enabled = true;
        setActiveMicLabel(activeTrack.label || 'Default Microphone');
        setIsHardwareMuted(activeTrack.muted);
        activeTrack.onmute = () => setIsHardwareMuted(true);
        activeTrack.onunmute = () => setIsHardwareMuted(false);
      }

      refreshDevices();

      // Web Audio API with zero-gain sink to ensure Chromium pulls hardware buffers
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioContextRef.current = audioCtx;

          if (audioCtx.state === 'suspended') {
            await audioCtx.resume();
          }

          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.2;

          // Crucial for Chromium: connect through a 0-gain sink to destination so WebAudio clocks frames
          const zeroGain = audioCtx.createGain();
          zeroGain.gain.setValueAtTime(0, audioCtx.currentTime);

          source.connect(analyser);
          analyser.connect(zeroGain);
          zeroGain.connect(audioCtx.destination);

          analyserRef.current = analyser;

          const freqData = new Uint8Array(analyser.frequencyBinCount);
          const timeData = new Uint8Array(analyser.fftSize);

          const checkLevels = () => {
            if (!analyserRef.current) return;
            analyserRef.current.getByteFrequencyData(freqData);
            analyserRef.current.getByteTimeDomainData(timeData);

            // 1. Peak frequency in human vocal range (bins 1 to 32)
            let maxFreq = 0;
            for (let i = 1; i < 35; i++) {
              if (freqData[i] > maxFreq) maxFreq = freqData[i];
            }
            const freqLevel = Math.min(100, Math.round((maxFreq / 160) * 100));

            // 2. Time-domain amplitude deviation from silence (128)
            let sumDev = 0;
            for (let i = 0; i < timeData.length; i++) {
              sumDev += Math.abs(timeData[i] - 128);
            }
            const avgDev = sumDev / timeData.length;
            const timeLevel = Math.min(100, Math.round(avgDev * 3.5));

            const currentVol = Math.max(freqLevel, timeLevel);
            setAudioLevel(currentVol);

            // Dynamic heights for 12 waveform bars based on frequency bins
            const sampleBins = [1, 2, 3, 5, 7, 9, 12, 15, 18, 22, 26, 30];
            const bars = sampleBins.map(bin => {
              const val = freqData[bin] || 0;
              return Math.min(100, Math.round((val / 140) * 100));
            });
            setFreqBars(bars);

            // Mark voice detected if speech energy is captured
            if (currentVol >= 2 || maxFreq >= 8 || avgDev > 1.0) {
              setHasDetectedAudio(true);
            }

            animFrameRef.current = requestAnimationFrame(checkLevels);
          };
          checkLevels();
        }
      } catch (audioErr) {
        console.warn('AudioContext volume monitor warning:', audioErr);
      }

      // Determine supported mimeType for recording
      const preferredMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg'
      ];
      let mimeType = '';
      for (const m of preferredMimes) {
        if (MediaRecorder.isTypeSupported(m)) {
          mimeType = m;
          break;
        }
      }

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      const startTime = Date.now();

      recorder.onstop = () => {
        const durationSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
        setRecordedDuration(durationSec);

        const chosenMime = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: chosenMime });

        console.info(`[AudioRecorder] Finished recording. Chunks: ${audioChunksRef.current.length}, Blob size: ${audioBlob.size} bytes`);

        if (localBlobUrl) {
          URL.revokeObjectURL(localBlobUrl);
        }
        const blobUrl = URL.createObjectURL(audioBlob);
        setLocalBlobUrl(blobUrl);

        const reader = new FileReader();
        reader.onloadend = () => {
          const base64Audio = reader.result as string;
          onAnswer(base64Audio, durationSec);
          if (pendingSaveResolverRef.current) {
            pendingSaveResolverRef.current({ audioBase64: base64Audio, durationSeconds: durationSec });
            pendingSaveResolverRef.current = null;
          }
        };
        reader.onerror = () => {
          if (pendingSaveResolverRef.current) {
            pendingSaveResolverRef.current(null);
            pendingSaveResolverRef.current = null;
          }
        };
        reader.readAsDataURL(audioBlob);

        // Cleanup stream & analyser after recording stops
        if (animFrameRef.current) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
          try { audioContextRef.current.close(); } catch {}
          audioContextRef.current = null;
        }
        stream.getTracks().forEach(track => {
          try { track.stop(); } catch {}
        });
        streamRef.current = null;
      };

      // Collect audio chunks every 200ms
      recorder.start(200);
      setIsRecording(true);
      setTimeLeft(maxDurationSeconds);
      if (!skipAttemptCount) {
        const nextCount = effectiveAttemptCount + 1;
        setInternalAttemptCount(nextCount);
        onAttemptStart?.(nextCount);
      }

      let remaining = maxDurationSeconds;
      timerIntervalRef.current = setInterval(() => {
        remaining -= 1;
        setTimeLeft(remaining);
        if (remaining <= 0) {
          stopRecording();
        }
      }, 1000);
    } catch (err: any) {
      console.error('Microphone error:', err);
      setRecorderError(
        err.message || 'Microphone access is required. Please check that your microphone is allowed in browser settings.'
      );
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.requestData();
      } catch {}
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    setIsRecording(false);
  };

  useImperativeHandle(ref, () => ({
    isRecording: () => isRecordingRef.current || mediaRecorderRef.current?.state === 'recording',
    stopAndSave: () => {
      if (!isRecordingRef.current && mediaRecorderRef.current?.state !== 'recording') {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const timeoutId = setTimeout(() => {
          if (pendingSaveResolverRef.current) {
            pendingSaveResolverRef.current(null);
            pendingSaveResolverRef.current = null;
          }
        }, 4000);

        pendingSaveResolverRef.current = (result) => {
          clearTimeout(timeoutId);
          resolve(result);
        };

        stopRecording();
      });
    }
  }), []);

  const togglePlay = () => {
    if (!audioPlayerRef.current) return;
    if (isPlaying) {
      audioPlayerRef.current.pause();
      setIsPlaying(false);
    } else {
      audioPlayerRef.current.play().then(() => {
        setIsPlaying(true);
      }).catch(err => {
        console.error('Audio playback error:', err);
        setIsPlaying(false);
      });
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = Number(e.target.value);
    setPlaybackTime(time);
    if (audioPlayerRef.current) {
      audioPlayerRef.current.currentTime = time;
    }
  };

  const handleReRecord = () => {
    if (hasReachedAttemptLimit) return;
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
    }
    setIsPlaying(false);
    if (localBlobUrl) {
      URL.revokeObjectURL(localBlobUrl);
      setLocalBlobUrl(null);
    }
    onClear();
  };

  const activeAudioSrc = localBlobUrl || existingAudio;

  return (
    <div className="space-y-4 my-4 p-5 rounded-xl border border-border bg-card shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-lg bg-primary/10 text-primary">
            <Mic className="h-5 w-5" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-foreground">Spoken Voice Answer</h4>
            <p className="text-xs text-muted-foreground">
              Maximum response duration: {maxDurationSeconds} seconds
              {maxAttempts !== undefined ? ` • Max attempts: ${maxAttempts}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {maxAttempts !== undefined && (
            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${
                hasReachedAttemptLimit
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : attemptsRemaining === 1
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {hasReachedAttemptLimit
                ? `Attempts: ${effectiveAttemptCount} / ${maxAttempts} (Limit Reached)`
                : `Attempts: ${effectiveAttemptCount} / ${maxAttempts} (${attemptsRemaining} left)`}
            </span>
          )}
          {existingAudio && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Answer Recorded
            </span>
          )}
        </div>
      </div>

      {isHardwareMuted && (
        <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 animate-pulse" />
          <div>
            <p className="font-semibold">Microphone Muted by Hardware or Windows</p>
            <p className="mt-0.5">
              Your microphone is currently muted in Windows Sound settings or via a keyboard mute button (e.g. Fn+F4 or headset inline switch). Please unmute it to record your voice.
            </p>
          </div>
        </div>
      )}

      {recorderError && (
        <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Microphone Access Error</p>
            <p>{recorderError}</p>
            <p className="mt-1 text-[11px] opacity-90">
              Check that your microphone is plugged in, not hardware-muted, and that permissions are granted in Chrome settings.
            </p>
          </div>
        </div>
      )}

      {existingAudio ? (
        // Recorded state - Candidate can listen to verify their speech or re-record
        <div className="space-y-3 p-4 rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20">
          <audio
            ref={audioPlayerRef}
            src={activeAudioSrc || undefined}
            onTimeUpdate={(e) => setPlaybackTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setTotalDuration(e.currentTarget.duration)}
            onEnded={() => {
              setIsPlaying(false);
              setPlaybackTime(0);
            }}
          />

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Recording saved ({recordedDuration || Math.round(totalDuration || 0)}s)
            </span>
            <span className="font-mono text-xs">
              {formatTime(playbackTime)} / {formatTime(totalDuration || recordedDuration)}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <Button
              type="button"
              onClick={togglePlay}
              size="sm"
              variant={isPlaying ? 'destructive' : 'default'}
              disabled={disabled}
              className="h-9 px-4 gap-2 text-xs font-semibold w-full sm:w-auto"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              {isPlaying ? 'Pause' : 'Play & Verify Voice Recording'}
            </Button>

            <input
              type="range"
              min={0}
              max={totalDuration || recordedDuration || 10}
              step={0.1}
              value={playbackTime}
              onChange={handleSeek}
              disabled={disabled}
              className="flex-1 w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-primary"
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReRecord}
              disabled={disabled || hasReachedAttemptLimit}
              className="h-9 px-3 text-xs gap-1.5 bg-white text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 focus:bg-white focus:text-rose-600 w-full sm:w-auto"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {hasReachedAttemptLimit
                ? `Re-record Limit Reached (${effectiveAttemptCount}/${maxAttempts})`
                : attemptsRemaining !== undefined
                ? `Delete & Re-record (${attemptsRemaining} left)`
                : 'Delete & Re-record'}
            </Button>
          </div>

          <div className="p-2.5 rounded-lg bg-emerald-100/70 dark:bg-emerald-950/40 border border-emerald-300/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Click <strong>"Play & Verify Voice Recording"</strong> above to listen and confirm your voice is recorded clearly!</span>
          </div>
        </div>
      ) : isRecording ? (
        // Active recording state with live waveform and visual feedback
        <div className="p-6 rounded-xl border-2 border-rose-500/60 bg-rose-50/70 dark:bg-rose-950/30 flex flex-col items-center justify-center space-y-4">
          <div className="relative flex items-center justify-center">
            <span className="animate-ping absolute inline-flex h-16 w-16 rounded-full bg-rose-400 opacity-60"></span>
            <div className="relative h-14 w-14 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg">
              <Mic className="h-7 w-7 animate-pulse" />
            </div>
          </div>

          <div className="text-center">
            <h5 className="font-bold text-base text-rose-800 dark:text-rose-200">
              Recording your answer... Speak now
            </h5>
            <p className="text-xs text-rose-700/80 dark:text-rose-300 mt-1">
              Time remaining: <span className="font-mono font-bold text-sm">{formatTime(timeLeft)}</span>
            </p>
            {activeMicLabel && (
              <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center justify-center gap-1">
                <Radio className="h-3 w-3 text-emerald-500 animate-pulse" />
                Mic: <span className="font-medium text-foreground">{activeMicLabel}</span>
              </p>
            )}
          </div>

          {/* Real-time Dynamic Equalizer Waveform */}
          <div className="flex items-end justify-center gap-1.5 h-16 w-full max-w-sm py-2 px-4 rounded-xl bg-background/95 border border-rose-200 shadow-inner">
            {freqBars.map((barVol, idx) => {
              const barHeight = Math.max(8, Math.min(52, Math.round((barVol * 0.44) + 8)));
              const isVoiceActive = barVol > 5 || audioLevel > 5 || hasDetectedAudio;
              return (
                <div
                  key={idx}
                  className={`w-3 rounded-full transition-all duration-75 ${
                    isVoiceActive
                      ? 'bg-gradient-to-t from-emerald-600 to-emerald-400 shadow-sm shadow-emerald-400'
                      : 'bg-muted-foreground/25'
                  }`}
                  style={{ height: `${barHeight}px` }}
                />
              );
            })}
          </div>

          {/* Mic Volume Activity Alert */}
          {hasDetectedAudio || audioLevel >= 3 ? (
            <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2 bg-emerald-100/90 dark:bg-emerald-950/60 px-3.5 py-1.5 rounded-full border border-emerald-400 shadow-sm animate-pulse">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
              <span>🟢 Voice Detected! Recording speech (Volume: {Math.max(audioLevel, 20)}%)</span>
            </div>
          ) : (
            <div className="text-xs font-medium text-amber-800 dark:text-amber-300 flex items-center gap-2 bg-amber-100/80 dark:bg-amber-950/50 px-3.5 py-1.5 rounded-full border border-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 animate-bounce" />
              <span>Listening for speech... Please speak into your microphone</span>
            </div>
          )}

          {/* Microphones switch during recording */}
          {audioDevices.length > 1 && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground bg-background/90 px-3 py-1.5 rounded-lg border border-border shadow-xs">
              <Settings2 className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="font-medium">Switch Mic:</span>
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  const newId = e.target.value;
                  setSelectedDeviceId(newId);
                  localStorage.setItem('preferred_mic_id', newId);
                  stopRecording();
                  setTimeout(() => startRecording(true), 150);
                }}
                className="bg-transparent font-medium text-foreground outline-none text-xs cursor-pointer max-w-[220px] truncate"
              >
                <option value="">Default System Microphone</option>
                {audioDevices.map(d => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microphone ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Time Countdown Bar */}
          <div className="w-full max-w-md h-2 rounded-full bg-rose-200 dark:bg-rose-900/60 overflow-hidden">
            <div
              className="h-full bg-rose-600 transition-all duration-1000 ease-linear"
              style={{ width: `${Math.max(0, (timeLeft / maxDurationSeconds) * 100)}%` }}
            />
          </div>

          <Button
            type="button"
            variant="destructive"
            onClick={stopRecording}
            className="h-10 px-6 gap-2 text-sm font-semibold shadow-md cursor-pointer hover:bg-rose-700"
          >
            <Square className="h-4 w-4 fill-current" />
            Stop & Save Voice Answer
          </Button>
        </div>
      ) : (
        // Initial state before recording
        <div className="p-6 rounded-xl border border-dashed border-border bg-muted/20 flex flex-col items-center justify-center text-center space-y-4">
          <div className="h-12 w-12 rounded-full bg-primary/10 text-primary flex items-center justify-center">
            <Mic className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">Click the button below to start voice recording</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              You will have up to {maxDurationSeconds} seconds to speak your answer
            </p>
          </div>

          <Button
            type="button"
            onClick={() => startRecording()}
            disabled={disabled || hasReachedAttemptLimit}
            className="h-10 px-6 gap-2 font-semibold shadow-sm cursor-pointer"
          >
            <Mic className="h-4 w-4" />
            {hasReachedAttemptLimit
              ? `Recording Limit Reached (${effectiveAttemptCount}/${maxAttempts})`
              : 'Start Voice Recording'}
          </Button>
        </div>
      )}
    </div>
  );
});

AudioAnswerRecorder.displayName = 'AudioAnswerRecorder';
