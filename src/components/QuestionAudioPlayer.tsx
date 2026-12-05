import React, { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Play, Pause, Volume2, RotateCcw } from 'lucide-react';

interface QuestionAudioPlayerProps {
  src: string;
  title?: string;
  autoPlay?: boolean;
  maxListens?: number;
  listenCount?: number;
  onListenCountChange?: (newCount: number) => void;
}

export const QuestionAudioPlayer: React.FC<QuestionAudioPlayerProps> = ({
  src,
  title = 'Listen to Question Audio Prompt',
  autoPlay = false,
  maxListens,
  listenCount,
  onListenCountChange
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [internalListenCount, setInternalListenCount] = useState(listenCount ?? 0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hasActiveListenRef = useRef(false);

  const effectiveListenCount = listenCount ?? internalListenCount;
  const listensRemaining = maxListens !== undefined ? Math.max(0, maxListens - effectiveListenCount) : undefined;
  const isPlayLimitReached = Boolean(
    maxListens !== undefined && effectiveListenCount >= maxListens && !hasActiveListenRef.current
  );
  const isRestartLimitReached = Boolean(
    maxListens !== undefined && effectiveListenCount >= maxListens
  );

  useEffect(() => {
    if (listenCount !== undefined) {
      setInternalListenCount(listenCount);
    }
  }, [listenCount]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    hasActiveListenRef.current = false;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      if (autoPlay && (maxListens === undefined || effectiveListenCount < maxListens)) {
        const nextCount = effectiveListenCount + 1;
        setInternalListenCount(nextCount);
        onListenCountChange?.(nextCount);
        hasActiveListenRef.current = true;
        audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {
          hasActiveListenRef.current = false;
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, autoPlay]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }

    if (!hasActiveListenRef.current) {
      if (maxListens !== undefined && effectiveListenCount >= maxListens) {
        return;
      }
      const nextCount = effectiveListenCount + 1;
      setInternalListenCount(nextCount);
      onListenCountChange?.(nextCount);
      hasActiveListenRef.current = true;
    }

    audioRef.current.play().then(() => {
      setIsPlaying(true);
    }).catch(err => {
      console.error('Audio play error:', err);
      setIsPlaying(false);
    });
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (maxListens !== undefined) return;
    const time = Number(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const restartAudio = () => {
    if (!audioRef.current) return;
    if (maxListens !== undefined && effectiveListenCount >= maxListens) {
      return;
    }
    const nextCount = effectiveListenCount + 1;
    setInternalListenCount(nextCount);
    onListenCountChange?.(nextCount);
    hasActiveListenRef.current = true;

    audioRef.current.currentTime = 0;
    setCurrentTime(0);
    audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {
      hasActiveListenRef.current = false;
    });
  };

  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="my-4 p-4 rounded-xl border border-primary/20 bg-primary/5 dark:bg-primary/10 shadow-sm">
      <audio
        ref={audioRef}
        src={src}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
          hasActiveListenRef.current = false;
        }}
        preload="metadata"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-lg bg-primary/10 text-primary">
            <Volume2 className="h-5 w-5 animate-pulse" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-foreground">{title}</h4>
            <p className="text-xs text-muted-foreground">
              {maxListens !== undefined
                ? `You can listen up to ${maxListens} times (${listensRemaining} remaining)`
                : 'Press play to listen to the question audio clip'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {maxListens !== undefined && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded-md border ${
                isPlayLimitReached
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : listensRemaining === 1
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {isPlayLimitReached
                ? `Listen Limit Reached (${effectiveListenCount}/${maxListens})`
                : `Listens: ${effectiveListenCount} / ${maxListens}`}
            </span>
          )}
          <span className="text-xs font-mono font-medium px-2.5 py-1 rounded-md bg-background border border-border">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          onClick={togglePlay}
          disabled={isPlayLimitReached}
          size="sm"
          className="h-9 px-4 gap-2 font-medium"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
          {isPlayLimitReached
            ? `Limit Reached (${effectiveListenCount}/${maxListens})`
            : isPlaying
            ? 'Pause'
            : 'Play Audio'}
        </Button>

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={restartAudio}
          disabled={isRestartLimitReached}
          className="h-9 w-9 shrink-0 bg-white text-[#008037] border-emerald-300 hover:bg-emerald-50 hover:text-[#008037] focus:bg-white focus:text-[#008037]"
          title={isRestartLimitReached ? 'Listen limit reached' : 'Restart from beginning (uses 1 listen)'}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>

        {/* Progress bar (non-seekable when listen limit is enforced) */}
        <div className="flex-1 relative flex items-center">
          {maxListens !== undefined ? (
            <div className="w-full h-2 bg-muted rounded-lg overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-100"
                style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
              />
            </div>
          ) : (
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={currentTime}
              onChange={handleSeek}
              className="w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-primary"
            />
          )}
        </div>
      </div>
    </div>
  );
};
