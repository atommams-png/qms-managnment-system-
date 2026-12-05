import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getExamByCode, getExamAccessStatus, registerCandidate } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { ArrowLeft, AlertTriangle, Mic, MicOff, Volume2, CheckCircle2, AlertCircle, RefreshCw, Play, Square, RotateCcw, Radio, FileText, X } from 'lucide-react';
import { toast } from 'sonner';
import Header from '@/components/Header';
import { detectDeviceAsync, DeviceInfo } from '@/lib/deviceDetector';
import DeviceBadge from '@/components/DeviceBadge';
import { CandidateCustomFieldFile, CandidateCustomFieldValue, CustomRegistrationField } from '@/lib/types';
import { fileToBase64 } from '@/lib/utils';

const CandidateRegister = () => {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [exam, setExam] = useState<any>(null);
  const [accessMessage, setAccessMessage] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [detectedDev, setDetectedDev] = useState<DeviceInfo | null>(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '', college: '', usn: '', department: '', section: '' });
  const [customValues, setCustomValues] = useState<Record<string, string | CandidateCustomFieldFile>>({});
  const [errors, setErrors] = useState({ name: '', email: '', phone: '' });

  // Microphone pre-flight check state
  const [micPermission, setMicPermission] = useState<'prompt' | 'granted' | 'denied' | 'unsupported'>('prompt');
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [freqBars, setFreqBars] = useState<number[]>(new Array(10).fill(0));
  const [soundEverDetected, setSoundEverDetected] = useState(false);
  const [isHardwareMuted, setIsHardwareMuted] = useState(false);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>(() => localStorage.getItem('preferred_mic_id') || '');
  const [micErrorMessage, setMicErrorMessage] = useState('');

  // Sample recording & playback test
  const [isSampleRecording, setIsSampleRecording] = useState(false);
  const [sampleCountdown, setSampleCountdown] = useState(0);
  const [sampleAudioUrl, setSampleAudioUrl] = useState<string | null>(null);
  const [isPlayingSample, setIsPlayingSample] = useState(false);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testAudioCtxRef = useRef<AudioContext | null>(null);
  const testAnimRef = useRef<number | null>(null);
  const sampleRecorderRef = useRef<MediaRecorder | null>(null);
  const sampleChunksRef = useRef<Blob[]>([]);
  const sampleAudioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const sampleTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Check if exam requires voice recording
  const requiresMicrophone = Boolean(
    exam?.questions?.some((q: any) => q.type === 'text-audio' || q.type === 'audio-audio')
  );

  // Detect student's device on component mount
  useEffect(() => {
    let isMounted = true;
    detectDeviceAsync().then(info => {
      if (isMounted) {
        setDetectedDev(info);
      }
    });
    return () => { isMounted = false; };
  }, []);

  // Load exam data
  useEffect(() => {
    const loadExam = async () => {
      if (!code) return;

      try {
        const access = await getExamAccessStatus(code);

        if (access.status === 'not_started') {
          setAccessMessage('Exam not yet active');
        } else if (access.status === 'expired') {
          setAccessMessage('Exam expired');
        } else if (access.status === 'inactive' || access.status === 'invalid') {
          setAccessMessage('Invalid exam code or inactive exam');
        } else {
          setExam(access.exam);
          setAccessMessage('');
        }
      } catch (error) {
        setAccessMessage('Error loading exam');
        console.error('Error loading exam:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadExam();
  }, [code]);

  // Stop mic testing and release audio hardware
  const stopMicTest = () => {
    if (testAnimRef.current) {
      cancelAnimationFrame(testAnimRef.current);
      testAnimRef.current = null;
    }
    if (sampleTimerRef.current) {
      clearInterval(sampleTimerRef.current);
      sampleTimerRef.current = null;
    }
    if (sampleRecorderRef.current && sampleRecorderRef.current.state === 'recording') {
      try { sampleRecorderRef.current.stop(); } catch {}
    }
    if (sampleAudioPlayerRef.current) {
      try { sampleAudioPlayerRef.current.pause(); } catch {}
      sampleAudioPlayerRef.current = null;
    }
    setIsSampleRecording(false);
    setIsPlayingSample(false);

    if (testAudioCtxRef.current && testAudioCtxRef.current.state !== 'closed') {
      try { testAudioCtxRef.current.close(); } catch {}
      testAudioCtxRef.current = null;
    }
    if (testStreamRef.current) {
      testStreamRef.current.getTracks().forEach(t => {
        try { t.stop(); } catch {}
      });
      testStreamRef.current = null;
    }
    setIsTestingMic(false);
    setAudioLevel(0);
    setFreqBars(new Array(10).fill(0));
  };

  // Clean up on component unmount
  useEffect(() => {
    return () => {
      stopMicTest();
      if (sampleAudioUrl) {
        URL.revokeObjectURL(sampleAudioUrl);
      }
    };
  }, [sampleAudioUrl]);

  // Request mic permission and run live volume meter
  const requestAndTestMic = async (micIdToUse?: string): Promise<boolean> => {
    stopMicTest();
    try {
      const targetMicId = micIdToUse !== undefined ? micIdToUse : selectedMicId;
      const constraints: MediaStreamConstraints = {
        audio: targetMicId && targetMicId !== 'default'
          ? {
              deviceId: { ideal: targetMicId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      testStreamRef.current = stream;
      setMicPermission('granted');
      setMicErrorMessage('');

      // Check hardware mute status
      const track = stream.getAudioTracks()[0];
      if (track) {
        setIsHardwareMuted(track.muted);
        track.onmute = () => setIsHardwareMuted(true);
        track.onunmute = () => setIsHardwareMuted(false);
      }

      // Enumerate available microphones
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const inputs = devs.filter(d => d.kind === 'audioinput');
        setAudioDevices(inputs);
        if (track && !selectedMicId) {
          const activeDev = inputs.find(i => i.label === track.label);
          if (activeDev) {
            setSelectedMicId(activeDev.deviceId);
            localStorage.setItem('preferred_mic_id', activeDev.deviceId);
          }
        }
      } catch {}

      // AudioContext setup with zeroGain -> destination sink to prevent Chromium clock stall
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const actx = new AudioCtx();
      testAudioCtxRef.current = actx;
      if (actx.state === 'suspended') {
        await actx.resume();
      }

      const source = actx.createMediaStreamSource(stream);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.2;

      const zeroGain = actx.createGain();
      zeroGain.gain.setValueAtTime(0, actx.currentTime);
      // CONNECT SOURCE -> ANALYSER -> ZERO_GAIN -> DESTINATION
      source.connect(analyser);
      analyser.connect(zeroGain);
      zeroGain.connect(actx.destination);

      setIsTestingMic(true);

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const timeData = new Uint8Array(analyser.fftSize);

      const checkVolume = () => {
        if (!testStreamRef.current) return;
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);

        let maxFreq = 0;
        for (let i = 1; i < 35; i++) {
          if (freqData[i] > maxFreq) maxFreq = freqData[i];
        }
        const freqVol = Math.min(100, Math.round((maxFreq / 160) * 100));

        let sumDev = 0;
        for (let i = 0; i < timeData.length; i++) {
          sumDev += Math.abs(timeData[i] - 128);
        }
        const timeVol = Math.min(100, Math.round((sumDev / timeData.length) * 3));

        const vol = Math.max(freqVol, timeVol);
        setAudioLevel(vol);

        const sampleBins = [1, 2, 4, 6, 8, 11, 15, 19, 23, 27];
        const bars = sampleBins.map(bin => {
          const val = freqData[bin] || 0;
          return Math.min(100, Math.round((val / 140) * 100));
        });
        setFreqBars(bars);

        if (vol >= 3) {
          setSoundEverDetected(true);
        }

        testAnimRef.current = requestAnimationFrame(checkVolume);
      };

      testAnimRef.current = requestAnimationFrame(checkVolume);
      return true;
    } catch (err: any) {
      console.error('Mic access request failed:', err);
      setMicPermission('denied');
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setMicErrorMessage('Microphone access was denied. Please allow microphone permissions in your browser address bar.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setMicErrorMessage('No microphone device found. Please connect a headset or microphone.');
      } else {
        setMicErrorMessage(`Microphone error: ${err.message || 'Unable to access microphone'}`);
      }
      return false;
    }
  };

  // Record a 3-second sample test so student can listen to their own voice
  const recordTestSample = async () => {
    if (isSampleRecording || isPlayingSample) return;
    if (!testStreamRef.current) {
      const ok = await requestAndTestMic();
      if (!ok) return;
    }
    const stream = testStreamRef.current;
    if (!stream) return;

    try {
      sampleChunksRef.current = [];
      const options = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? { mimeType: 'audio/webm;codecs=opus' }
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? { mimeType: 'audio/mp4' }
        : undefined;

      const recorder = new MediaRecorder(stream, options);
      sampleRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          sampleChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(sampleChunksRef.current, { type: mime });
        if (blob.size > 0) {
          if (sampleAudioUrl) URL.revokeObjectURL(sampleAudioUrl);
          const url = URL.createObjectURL(blob);
          setSampleAudioUrl(url);
          setSoundEverDetected(true);

          // Auto play the recording
          setIsPlayingSample(true);
          const audio = new Audio(url);
          sampleAudioPlayerRef.current = audio;
          audio.onended = () => setIsPlayingSample(false);
          audio.onerror = () => setIsPlayingSample(false);
          audio.play().catch(() => setIsPlayingSample(false));
        }
        setIsSampleRecording(false);
      };

      recorder.start();
      setIsSampleRecording(true);
      setSampleCountdown(3);

      let count = 3;
      if (sampleTimerRef.current) clearInterval(sampleTimerRef.current);
      sampleTimerRef.current = setInterval(() => {
        count--;
        setSampleCountdown(count);
        if (count <= 0) {
          if (sampleTimerRef.current) clearInterval(sampleTimerRef.current);
          try {
            if (recorder.state === 'recording') recorder.stop();
          } catch {}
        }
      }, 1000);
    } catch (err) {
      console.error('Sample recording failed:', err);
      setIsSampleRecording(false);
    }
  };

  const playRecordedSample = () => {
    if (!sampleAudioUrl) return;
    setIsPlayingSample(true);
    const audio = new Audio(sampleAudioUrl);
    sampleAudioPlayerRef.current = audio;
    audio.onended = () => setIsPlayingSample(false);
    audio.onerror = () => setIsPlayingSample(false);
    audio.play().catch(() => setIsPlayingSample(false));
  };

  // Check microphone permissions on mount and when exam loads
  useEffect(() => {
    if (!navigator.permissions?.query) return;
    navigator.permissions.query({ name: 'microphone' as PermissionName })
      .then(res => {
        setMicPermission(res.state as 'prompt' | 'granted' | 'denied');
        if (res.state === 'granted' && requiresMicrophone) {
          requestAndTestMic();
        }
        res.onchange = () => {
          const newState = res.state as 'prompt' | 'granted' | 'denied';
          setMicPermission(newState);
          if (newState === 'granted' && requiresMicrophone) {
            requestAndTestMic();
          } else if (newState === 'denied') {
            stopMicTest();
          }
        };
      })
      .catch(() => {});
  }, [requiresMicrophone]);

  const validateName = (name: string) => {
    if (!name.trim()) return 'Name is required';
    if (!/^[a-zA-Z\s'-]+$/.test(name.trim())) return 'Name can only contain letters, spaces, hyphens, and apostrophes';
    if (name.trim().length < 2) return 'Name must be at least 2 characters long';
    return '';
  };

  const validateEmail = (email: string) => {
    if (!email.trim()) return 'Email is required';
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) return 'Please enter a valid email address';
    return '';
  };

  const validatePhone = (phone: string) => {
    if (!phone.trim()) return 'Phone number is required';
    const phoneRegex = /^[6-9]\d{9}$/;
    if (!phoneRegex.test(phone.trim())) return 'Please enter a valid 10-digit phone number starting with 6-9';
    return '';
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">Loading exam...</p>
      </div>
    );
  }

  if (accessMessage) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{accessMessage}</p>
        <Button onClick={() => navigate('/')}>Go Home</Button>
      </div>
    );
  }

  if (!exam) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">Exam not found or inactive</p>
        <Button onClick={() => navigate('/')}>Go Home</Button>
      </div>
    );
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    const nameError = validateName(form.name);
    const emailError = validateEmail(form.email);
    const phoneError = validatePhone(form.phone);

    setErrors({ name: nameError, email: emailError, phone: phoneError });

    if (nameError || emailError || phoneError) {
      toast.error('Please fix the validation errors');
      return;
    }

    if (Object.values(form).some(v => !v.trim())) {
      toast.error('Fill all fields');
      return;
    }

    const registrationFields: CustomRegistrationField[] = Array.isArray(exam.registrationFields)
      ? exam.registrationFields
      : [];

    for (const field of registrationFields) {
      const val = customValues[field.id];
      if (field.required) {
        if (field.type === 'file') {
          const fileVal = val as CandidateCustomFieldFile | undefined;
          if (!fileVal || !fileVal.dataUrl) {
            toast.error(`Please upload "${field.label}"`);
            return;
          }
        } else if (!val || !String(val).trim()) {
          toast.error(`Please fill "${field.label}"`);
          return;
        }
      }
    }

    const customFieldsPayload: Record<string, CandidateCustomFieldValue> = {};
    for (const field of registrationFields) {
      const val = customValues[field.id];
      if (field.type === 'file') {
        const fileVal = val as CandidateCustomFieldFile | undefined;
        if (fileVal && fileVal.dataUrl) {
          customFieldsPayload[field.id] = {
            label: field.label,
            type: field.type,
            value: fileVal,
          };
        }
      } else if (val !== undefined && String(val).trim() !== '') {
        customFieldsPayload[field.id] = {
          label: field.label,
          type: field.type,
          value: String(val).trim(),
        };
      }
    }

    // Verify microphone permission before entering if exam has voice questions
    if (requiresMicrophone) {
      if (micPermission !== 'granted') {
        toast.info('This exam requires microphone access. Requesting permission...');
        const ok = await requestAndTestMic();
        if (!ok) {
          toast.error('Microphone permission is required to start this exam. Please grant access.');
          return;
        }
      }
      if (!soundEverDetected) {
        toast.warning('Please test your microphone by speaking or recording a sample before starting.');
        return;
      }
    }

    // Cleanly release test stream so browser mic indicator releases before entering exam
    stopMicTest();

    // Refresh device detection right at submission time for maximum accuracy
    const currentDevice = await detectDeviceAsync();

    // Enter fullscreen immediately from the user gesture before any async work starts.
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        // Browser may block fullscreen; exam can still proceed.
      });
    }

    // Register candidate with verified device telemetry
    const res = await registerCandidate({
      ...form,
      customFields: Object.keys(customFieldsPayload).length > 0 ? customFieldsPayload : undefined,
      examId: exam.id,
      deviceType: currentDevice.deviceType,
      deviceName: currentDevice.deviceLabel,
      deviceOs: currentDevice.os,
      isDesktopMode: currentDevice.isDesktopMode,
      deviceInfo: currentDevice.deviceDetails
    });

    if (res.success && res.data) {
      toast.success('Registered! Starting exam...');
      navigate(`/exam/${code}/take`, {
        state: {
          candidateId: res.data.id,
          examId: exam.id,
          deviceInfo: currentDevice
        }
      });
    } else {
      toast.error(res.error || 'Registration failed');
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  };

  const update = (key: string, value: string) => {
    setForm(prev => ({ ...prev, [key]: value }));
    if (key === 'name') setErrors(prev => ({ ...prev, name: '' }));
    if (key === 'email') setErrors(prev => ({ ...prev, email: '' }));
    if (key === 'phone') setErrors(prev => ({ ...prev, phone: '' }));
  };

  const handleCustomFileSelect = async (field: CustomRegistrationField, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isAllowed = file.type.startsWith('image/') || file.type === 'application/pdf';
    if (!isAllowed) {
      toast.error('Please upload an image (JPG/PNG) or PDF file');
      e.target.value = '';
      return;
    }

    const maxBytes = 2 * 1024 * 1024;
    if (file.size > maxBytes) {
      toast.error('File size must be 2 MB or less');
      e.target.value = '';
      return;
    }

    try {
      const dataUrl = await fileToBase64(file);
      setCustomValues(prev => ({
        ...prev,
        [field.id]: {
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          dataUrl,
        },
      }));
      toast.success(`${field.label} uploaded`);
    } catch {
      toast.error(`Failed to read ${file.name}`);
    }
  };

  return (
    <div className="min-h-screen pt-20 bg-background">
      <Header title="Register for Exam">
        <Button variant="ghost" size="sm" onClick={() => navigate('/')}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Back
        </Button>
      </Header>
      <div className="flex items-center justify-center p-4">
        <Card className="w-full max-w-lg animate-fade-in">
          <CardHeader>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle>Candidate Registration</CardTitle>
              {detectedDev && (
                <DeviceBadge
                  deviceLabel={detectedDev.deviceLabel}
                  deviceType={detectedDev.deviceType}
                  deviceOs={detectedDev.os}
                  isDesktopMode={detectedDev.isDesktopMode}
                  deviceInfo={detectedDev.deviceDetails}
                  size="sm"
                />
              )}
            </div>
            <CardDescription>
              Exam: <span className="font-semibold">{exam.name}</span> · {exam.questions.length} questions · {exam.settings.duration} min
            </CardDescription>

            {detectedDev?.isDesktopMode && (
              <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Device Notice:</span> You are using a mobile device with <strong>Desktop Site</strong> mode enabled. The exam system has accurately fingerprinted your device and logged this for the examination proctors.
                </div>
              </div>
            )}
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  { key: 'name', label: 'Full Name', placeholder: 'Atom' },
                  { key: 'email', label: 'Email', placeholder: 'atom@example.com', type: 'email' },
                  { key: 'phone', label: 'Phone', placeholder: '0123456789', type: 'tel' },
                  { key: 'college', label: 'College Name', placeholder: 'ABC University' },
                  { key: 'usn', label: 'USN / Roll No', placeholder: '1AB20CS001' },
                  { key: 'department', label: 'Department', placeholder: 'Computer Science' },
                  { key: 'section', label: 'Section', placeholder: 'A' },
                ].map(({ key, label, placeholder, type }) => (
                  <div key={key} className="space-y-2">
                    <Label>{label}</Label>
                    <Input
                      type={type || 'text'}
                      placeholder={placeholder}
                      value={(form as any)[key]}
                      onChange={e => update(key, e.target.value)}
                      required
                      className={errors[key as keyof typeof errors] ? 'border-red-500' : ''}
                    />
                    {errors[key as keyof typeof errors] && (
                      <p className="text-sm text-red-500">{errors[key as keyof typeof errors]}</p>
                    )}
                  </div>
                ))}
              </div>

              {/* Dynamic Custom Registration & Marks Card Fields */}
              {Array.isArray(exam.registrationFields) && exam.registrationFields.length > 0 && (
                <div className="pt-4 border-t border-border space-y-3">
                  <div>
                    <h4 className="text-sm font-semibold text-foreground">
                      Additional Student &amp; Marks Card Details
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Please provide the required academic / entrance test details below
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {(exam.registrationFields as CustomRegistrationField[]).map((field) => {
                      const val = customValues[field.id];
                      const isWide = field.type === 'textarea' || field.type === 'file';
                      return (
                        <div key={field.id} className={`space-y-2 ${isWide ? 'sm:col-span-2' : ''}`}>
                          <Label>
                            {field.label}
                            {field.required && <span className="text-destructive ml-1">*</span>}
                          </Label>

                          {field.type === 'textarea' ? (
                            <Textarea
                              placeholder={field.placeholder || `Enter ${field.label}`}
                              value={typeof val === 'string' ? val : ''}
                              onChange={(e) => setCustomValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                              required={field.required}
                              rows={2}
                            />
                          ) : field.type === 'select' ? (
                            <select
                              aria-label={field.label}
                              value={typeof val === 'string' ? val : ''}
                              onChange={(e) => setCustomValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                              required={field.required}
                              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                            >
                              <option value="">Select {field.label}</option>
                              {(field.options || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : field.type === 'file' ? (
                            <div className="space-y-2">
                              {(() => {
                                const fileVal = typeof val === 'object' && val !== null ? (val as CandidateCustomFieldFile) : null;
                                return (
                                  <>
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="file"
                                        accept="image/*,.pdf,application/pdf"
                                        onChange={(e) => handleCustomFileSelect(field, e)}
                                        className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-xs sm:text-sm file:border-0 file:bg-transparent file:text-xs file:font-semibold file:text-foreground cursor-pointer"
                                      />
                                      {fileVal && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="icon"
                                          onClick={() => {
                                            setCustomValues(prev => {
                                              const next = { ...prev };
                                              delete next[field.id];
                                              return next;
                                            });
                                          }}
                                          className="h-9 w-9 bg-white text-rose-600 border-rose-200 hover:bg-rose-600 hover:text-white focus:bg-white focus:text-rose-600"
                                          title="Remove uploaded file"
                                        >
                                          <X className="h-4 w-4" />
                                        </Button>
                                      )}
                                    </div>
                                    {field.placeholder && !fileVal && (
                                      <p className="text-[11px] text-muted-foreground">{field.placeholder}</p>
                                    )}
                                    {fileVal && (
                                      <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-2">
                                        {fileVal.fileType.startsWith('image/') ? (
                                          <img
                                            src={fileVal.dataUrl}
                                            alt={fileVal.fileName}
                                            className="h-12 w-12 rounded object-cover border border-emerald-200 shrink-0"
                                          />
                                        ) : (
                                          <div className="h-10 w-10 rounded bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                                            <FileText className="h-5 w-5" />
                                          </div>
                                        )}
                                        <div className="min-w-0 flex-1">
                                          <p className="text-xs font-semibold text-gray-900 truncate">{fileVal.fileName}</p>
                                          <p className="text-[11px] text-muted-foreground">
                                            {(fileVal.fileSize / 1024).toFixed(1)} KB
                                          </p>
                                        </div>
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          ) : (
                            <Input
                              type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                              step={field.type === 'number' ? 'any' : undefined}
                              placeholder={field.placeholder || `Enter ${field.label}`}
                              value={typeof val === 'string' ? val : ''}
                              onChange={(e) => setCustomValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                              required={field.required}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Microphone Pre-Flight Verification for Voice Exams */}
              {requiresMicrophone && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <div className={`flex h-8 w-8 items-center justify-center rounded-full ${micPermission === 'granted' ? 'bg-emerald-100 text-emerald-700' : 'bg-sky-100 text-sky-700'}`}>
                        <Mic className="h-4 w-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                          Microphone Verification
                          <span className="text-[11px] font-medium text-red-500">* Required</span>
                        </h4>
                        <p className="text-xs text-muted-foreground">
                          This exam includes spoken voice questions.
                        </p>
                      </div>
                    </div>
                    <div>
                      {micPermission === 'granted' ? (
                        soundEverDetected ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Mic Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 border border-amber-300 animate-pulse">
                            <AlertTriangle className="h-3.5 w-3.5" /> Speak to Test Mic
                          </span>
                        )
                      ) : micPermission === 'denied' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800 border border-red-300">
                          <AlertCircle className="h-3.5 w-3.5" /> Blocked
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 border border-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5" /> Permission Needed
                        </span>
                      )}
                    </div>
                  </div>

                  {micPermission === 'denied' && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 space-y-1.5">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                        Microphone access is blocked in your browser
                      </div>
                      <p className="text-red-700">
                        {micErrorMessage || 'To take this exam, please click the lock/settings icon in your browser address bar, set Microphone to Allow, and click retry below.'}
                      </p>
                      <button
                        type="button"
                        className="mt-1 h-7 px-3 text-xs font-semibold rounded-md border border-red-300 bg-white hover:bg-red-50 text-red-800 transition-colors shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                        onClick={() => requestAndTestMic()}
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-red-600" />
                        Retry Microphone Access
                      </button>
                    </div>
                  )}

                  {micPermission !== 'granted' && micPermission !== 'denied' && (
                    <button
                      type="button"
                      className="w-full h-9 px-4 text-xs font-semibold rounded-md border border-sky-300 bg-white hover:bg-sky-50 text-sky-900 transition-colors shadow-xs cursor-pointer inline-flex items-center justify-center gap-1.5"
                      onClick={() => requestAndTestMic()}
                    >
                      <Mic className="h-4 w-4 text-sky-600" />
                      Grant Microphone Permission & Test Audio
                    </button>
                  )}

                  {micPermission === 'granted' && (
                    <div className="space-y-2 pt-1">
                      {/* Device selector if multiple microphones found */}
                      {audioDevices.length > 1 && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground bg-white p-2 rounded-lg border border-sky-100">
                          <span className="font-medium shrink-0">Input Mic:</span>
                          <select
                            value={selectedMicId}
                            onChange={(e) => {
                              const id = e.target.value;
                              setSelectedMicId(id);
                              localStorage.setItem('preferred_mic_id', id);
                              requestAndTestMic(id);
                            }}
                            className="bg-transparent font-medium text-foreground outline-none text-xs cursor-pointer w-full truncate"
                          >
                            <option value="">Default System Microphone</option>
                            {audioDevices.map(d => (
                              <option key={d.deviceId} value={d.deviceId}>
                                {d.label || `Microphone (${d.deviceId.slice(0, 6)})`}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Live sound check area */}
                      <div className="p-3 rounded-lg bg-white border border-sky-100 space-y-2.5 shadow-xs">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-foreground flex items-center gap-1.5">
                            <Volume2 className={`h-3.5 w-3.5 ${audioLevel > 10 ? 'text-emerald-600' : 'text-muted-foreground'}`} />
                            Live Microphone Volume
                          </span>
                          <span className="font-mono text-xs font-semibold text-muted-foreground">
                            {audioLevel}%
                          </span>
                        </div>

                        {/* Visual jumping frequency equalizer bars */}
                        <div className="flex items-end justify-center gap-1.5 h-9 px-3 py-1 bg-slate-50 rounded-lg border border-slate-100">
                          {freqBars.map((val, i) => (
                            <div
                              key={i}
                              className={`w-2.5 rounded-full transition-all duration-75 ${
                                val > 5 || audioLevel > 5 ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                              style={{ height: `${Math.max(4, Math.min(28, Math.round(val * 0.28) + 4))}px` }}
                            />
                          ))}
                        </div>

                        {/* Volume meter bar */}
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden p-0.5">
                          <div
                            className={`h-full rounded-full transition-all duration-75 ${
                              audioLevel > 50
                                ? 'bg-emerald-600'
                                : audioLevel > 15
                                ? 'bg-emerald-500'
                                : audioLevel > 3
                                ? 'bg-sky-400'
                                : 'bg-slate-300'
                            }`}
                            style={{ width: `${Math.max(3, audioLevel)}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-xs pt-0.5">
                          {soundEverDetected ? (
                            <span className="text-emerald-600 font-medium flex items-center gap-1">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                              Voice detected! Microphone is verified.
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium flex items-center gap-1 animate-pulse">
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                              Speak into your mic or record a sample...
                            </span>
                          )}
                          <button
                            type="button"
                            className="h-6 px-2.5 text-xs font-semibold rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 transition-colors shadow-2xs cursor-pointer inline-flex items-center gap-1"
                            onClick={() => isTestingMic ? stopMicTest() : requestAndTestMic()}
                          >
                            {isTestingMic ? 'Pause Meter' : 'Resume Meter'}
                          </button>
                        </div>

                        {/* Interactive 3-Sec Sample Record & Playback button */}
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                          {isSampleRecording ? (
                            <div className="flex items-center gap-2 text-xs font-semibold text-rose-600 animate-pulse">
                              <Radio className="h-4 w-4" />
                              Say "Hello, testing 1, 2, 3" ({sampleCountdown}s remaining...)
                            </div>
                          ) : isPlayingSample ? (
                            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                              <Volume2 className="h-4 w-4 animate-bounce" />
                              Playing back your voice... Listen to hear yourself!
                            </div>
                          ) : sampleAudioUrl ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                className="h-7 px-3 text-xs font-semibold rounded-md border border-emerald-400 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 transition-colors shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                                onClick={playRecordedSample}
                              >
                                <Play className="h-3.5 w-3.5 fill-emerald-700 text-emerald-700" />
                                Replay Voice Sample
                              </button>
                              <button
                                type="button"
                                className="h-7 px-3 text-xs font-semibold rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 transition-colors shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                                onClick={recordTestSample}
                              >
                                <RotateCcw className="h-3.5 w-3.5 text-slate-600" />
                                Re-test
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="h-7 px-3 text-xs font-semibold rounded-md border border-sky-300 bg-sky-50/80 hover:bg-sky-100 text-sky-900 transition-colors shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                              onClick={recordTestSample}
                            >
                              <Mic className="h-3.5 w-3.5 text-sky-700" />
                              Record 3-Sec Sample & Play Back
                            </button>
                          )}
                        </div>

                        {isHardwareMuted && (
                          <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[11px] flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            Microphone is muted in Windows or headset switch. Please unmute to speak.
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <Button type="submit" className="w-full" size="lg">Start Exam</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default CandidateRegister;
