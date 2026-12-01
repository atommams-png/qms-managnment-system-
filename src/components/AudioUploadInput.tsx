import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Mic, Square, Upload, Play, Pause, Trash2, Volume2, AlertCircle, AlertTriangle, CheckCircle2, Settings2 } from 'lucide-react';

interface AudioUploadInputProps {
  label?: string;
  value?: string;
  onChange: (value: string) => void;
  required?: boolean;
}

export const AudioUploadInput: React.FC<AudioUploadInputProps> = ({
  label = 'Question Audio Prompt',
  value,
  onChange,
  required = false
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [hasDetectedAudio, setHasDetectedAudio] = useState(false);

  // Microphones
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Load available microphone devices without forcing non-default device
  useEffect(() => {
    const loadDevices = async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter(d => d.kind === 'audioinput');
        setAudioDevices(mics);
      } catch (e) {
        console.warn('Could not enumerate audio devices:', e);
      }
    };
    loadDevices();
  }, []);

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
    };
  }, [cleanupAudio]);

  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('audio/')) {
      setAudioError('Please select a valid audio file (MP3, WAV, M4A, WEBM, OGG)');
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      setAudioError('Audio file must be under 25MB');
      return;
    }

    setAudioError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      onChange(result);
    };
    reader.onerror = () => {
      setAudioError('Failed to read audio file');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const startRecording = async () => {
    try {
      setAudioError(null);
      setAudioLevel(0);
      setHasDetectedAudio(false);
      cleanupAudio();

      let stream: MediaStream;
      try {
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: true
        };
        if (selectedDeviceId && selectedDeviceId !== 'default') {
          audioConstraints.deviceId = { exact: selectedDeviceId };
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints
        });
      } catch (err) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      streamRef.current = stream;
      stream.getAudioTracks().forEach(t => { t.enabled = true; });

      // Refresh devices with readable labels now that mic permission was granted
      try {
        const refreshed = await navigator.mediaDevices.enumerateDevices();
        const mics = refreshed.filter(d => d.kind === 'audioinput');
        if (mics.length > 0) setAudioDevices(mics);
      } catch {}

      // AudioContext equalizer for live feedback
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
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.2;

          source.connect(analyser);

          analyserRef.current = analyser;

          const timeData = new Uint8Array(analyser.fftSize);
          const freqData = new Uint8Array(analyser.frequencyBinCount);

          const checkVolume = () => {
            if (!analyserRef.current) return;

            // RMS Time-Domain
            analyserRef.current.getByteTimeDomainData(timeData);
            let sumSquares = 0;
            for (let i = 0; i < timeData.length; i++) {
              const val = (timeData[i] - 128) / 128;
              sumSquares += val * val;
            }
            const rms = Math.sqrt(sumSquares / timeData.length);
            const rmsVolume = Math.min(100, Math.round(rms * 400));

            // Frequency Voice Band
            analyserRef.current.getByteFrequencyData(freqData);
            let maxFreq = 0;
            const speechBins = Math.min(45, freqData.length);
            for (let i = 1; i < speechBins; i++) {
              if (freqData[i] > maxFreq) maxFreq = freqData[i];
            }
            const freqVolume = Math.min(100, Math.round((maxFreq / 255) * 100));

            const liveVol = Math.max(rmsVolume, freqVolume);
            setAudioLevel(liveVol);

            if (liveVol >= 3) {
              setHasDetectedAudio(true);
            }

            animFrameRef.current = requestAnimationFrame(checkVolume);
          };
          checkVolume();
        }
      } catch (audioCtxErr) {
        console.warn('AudioContext visualization setup failed:', audioCtxErr);
      }

      audioChunksRef.current = [];

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg'
      ];
      let selectedMimeType = '';
      for (const mime of preferredTypes) {
        if (MediaRecorder.isTypeSupported(mime)) {
          selectedMimeType = mime;
          break;
        }
      }

      const recorder = selectedMimeType
        ? new MediaRecorder(stream, { mimeType: selectedMimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        if (audioChunksRef.current.length === 0) {
          setAudioError('No audio data was recorded. Please ensure microphone is active and not muted.');
          setIsRecording(false);
          return;
        }

        const mime = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: mime });

        const reader = new FileReader();
        reader.onloadend = () => {
          const base64Audio = reader.result as string;
          onChange(base64Audio);
          setIsRecording(false);
        };
        reader.readAsDataURL(audioBlob);
      };

      recorder.start(200);
      setIsRecording(true);
      setRecordingDuration(0);

      timerIntervalRef.current = setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);
    } catch (err: any) {
      console.error('Microphone access denied:', err);
      setAudioError(err.message || 'Microphone access denied. Please allow microphone permissions.');
      cleanupAudio();
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.requestData();
      } catch (e) {
        console.warn('requestData error:', e);
      }
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {
        console.warn('stop recorder error:', e);
      }
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try { track.stop(); } catch {}
      });
      streamRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try { audioContextRef.current.close(); } catch {}
      audioContextRef.current = null;
    }
  };

  const togglePlay = () => {
    if (!audioPlayerRef.current) return;
    if (isPlaying) {
      audioPlayerRef.current.pause();
      setIsPlaying(false);
    } else {
      audioPlayerRef.current.play().then(() => {
        setIsPlaying(true);
      }).catch(err => {
        console.error('Audio play error:', err);
        setIsPlaying(false);
      });
    }
  };

  const clearAudio = () => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
    }
    setIsPlaying(false);
    setCurrentTime(0);
    onChange('');
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="font-medium text-sm flex items-center gap-1.5">
          <Volume2 className="h-4 w-4 text-primary" />
          {label} {required && <span className="text-destructive">*</span>}
        </Label>
        {value && (
          <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Audio prompt loaded
          </span>
        )}
      </div>

      {audioError && (
        <div className="p-2.5 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{audioError}</span>
        </div>
      )}

      {value ? (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 rounded-lg border border-border bg-muted/40">
          <audio
            ref={audioPlayerRef}
            src={value}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setTotalDuration(e.currentTarget.duration)}
            onEnded={() => {
              setIsPlaying(false);
              setCurrentTime(0);
            }}
            className="hidden"
          />

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <Button
              type="button"
              size="sm"
              variant={isPlaying ? 'destructive' : 'default'}
              onClick={togglePlay}
              className="h-9 px-3 gap-1.5 text-xs font-medium"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause' : 'Play Audio Prompt'}
            </Button>

            <span className="text-xs text-muted-foreground font-mono">
              {formatTime(currentTime)} / {formatTime(totalDuration || 0)}
            </span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              className="h-8 text-xs gap-1"
            >
              <Upload className="h-3.5 w-3.5" />
              Replace File
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={clearAudio}
              className="h-8 text-xs text-destructive hover:bg-destructive/10 gap-1"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          </div>
        </div>
      ) : isRecording ? (
        <div className="p-3.5 rounded-lg border border-rose-300 bg-rose-50/70 dark:bg-rose-950/30 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-600"></span>
              </span>
              <span className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                Recording Voice Prompt...
              </span>
              <span className="font-mono text-xs px-2 py-0.5 rounded bg-rose-200/60 dark:bg-rose-900/60 font-semibold text-rose-800 dark:text-rose-200">
                {formatTime(recordingDuration)}
              </span>
            </div>

            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={stopRecording}
              className="h-8 text-xs gap-1.5"
            >
              <Square className="h-3 w-3 fill-current" />
              Finish & Save Prompt
            </Button>
          </div>

          {/* Equalizer & Audio Level Monitor */}
          <div className="flex items-center gap-3 pt-1 border-t border-rose-200 dark:border-rose-900/60">
            <div className="flex items-end gap-1 h-6">
              {[0.3, 0.6, 0.9, 0.5, 0.8, 1, 0.7, 0.4].map((multiplier, idx) => {
                const effectiveVol = Math.max(audioLevel, hasDetectedAudio ? 12 : 3);
                const barHeight = Math.max(4, Math.min(24, Math.round(effectiveVol * multiplier * 0.25) + 4));
                const isActive = audioLevel >= 3;
                return (
                  <span
                    key={idx}
                    className={`w-1.5 rounded-full transition-all duration-75 ${
                      isActive ? 'bg-emerald-500 shadow-sm shadow-emerald-300' : 'bg-rose-300/60 dark:bg-rose-800/60'
                    }`}
                    style={{ height: `${barHeight}px` }}
                  />
                );
              })}
            </div>

            {hasDetectedAudio || audioLevel >= 3 ? (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                Voice detected & recording
              </span>
            ) : (
              <span className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500 animate-bounce" />
                Listening... Please speak into microphone
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {audioDevices.length > 1 && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/30 px-2.5 py-1 rounded border">
              <Settings2 className="h-3 w-3 text-primary" />
              <span>Microphone:</span>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="bg-transparent font-medium text-foreground outline-none text-xs cursor-pointer"
              >
                {audioDevices.map(d => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microphone ${d.deviceId.slice(0, 5)}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 text-xs gap-2 border-dashed border-2 hover:border-primary/60"
            >
              <Upload className="h-4 w-4 text-primary" />
              Upload Audio File (MP3, WAV, M4A)
            </Button>

            <span className="text-xs text-muted-foreground font-medium">or</span>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={startRecording}
              className="h-9 text-xs gap-2"
            >
              <Mic className="h-4 w-4 text-rose-500" />
              Record Audio Prompt Now
            </Button>
          </div>
        </div>
      )}

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
        className="hidden"
      />
    </div>
  );
};
