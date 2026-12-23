import { useEffect, useState } from 'react';

interface TimerBarProps {
  endsAt: number | null;
  durationMs: number;
}

export function TimerBar({ endsAt, durationMs }: TimerBarProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!endsAt || durationMs <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [endsAt, durationMs]);

  if (!endsAt || durationMs <= 0) return null;

  const remainingMs = Math.max(0, endsAt - now);
  const seconds = Math.ceil(remainingMs / 1000);
  const pct = Math.max(0, Math.min(100, (remainingMs / durationMs) * 100));
  const urgent = seconds <= 5;

  return (
    <div className={`timer-broadcast ${urgent ? 'urgent' : ''}`}>
      <div className="timer-track">
        <div className="timer-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="timer-clock">{seconds}</div>
    </div>
  );
}
