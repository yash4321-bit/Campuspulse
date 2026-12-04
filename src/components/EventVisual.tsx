import { useState } from 'react';
import { Calendar, Cpu, Code2, Music, Rocket, Trophy, Gamepad2, BookOpen, Wrench, Mic } from 'lucide-react';

interface EventVisualProps {
  imageUrl?: string | null;
  title: string;
  categoryName?: string;
  className?: string;
}

function getCategoryIcon(categoryName = '') {
  const lower = categoryName.toLowerCase();
  if (lower.includes('coding')) return Code2;
  if (lower.includes('hackathon')) return Rocket;
  if (lower.includes('cultural')) return Music;
  if (lower.includes('sport')) return Trophy;
  if (lower.includes('gaming')) return Gamepad2;
  if (lower.includes('workshop')) return Wrench;
  if (lower.includes('seminar')) return Mic;
  if (lower.includes('academic')) return BookOpen;
  if (lower.includes('technical')) return Cpu;
  return Calendar;
}

export function EventVisual({ imageUrl, title, categoryName = '', className = '' }: EventVisualProps) {
  const [failed, setFailed] = useState(false);
  const Icon = getCategoryIcon(categoryName);

  if (imageUrl && !failed) {
    return (
      <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
        <img
          src={imageUrl}
          alt={title}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  // Bespoke architectural SVG + typographic visual for slots beyond the generated photo batch
  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-violet-950 text-white flex flex-col justify-between p-5 ${className}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 400 260"
        className="absolute inset-0 h-full w-full opacity-20 pointer-events-none"
      >
        <defs>
          <pattern id="cp-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M 32 0 L 0 0 0 32" fill="none" stroke="currentColor" strokeWidth="0.7" />
          </pattern>
        </defs>
        <rect width="400" height="260" fill="url(#cp-grid)" />
        <circle cx="330" cy="50" r="90" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="330" cy="50" r="55" fill="none" stroke="currentColor" strokeWidth="0.7" />
      </svg>

      <div className="relative z-10 flex items-center justify-between text-xs text-slate-300">
        <span className="font-medium tracking-wide">{categoryName || 'Campus Event'}</span>
        <Icon className="h-4 w-4 text-violet-300" />
      </div>

      <div className="relative z-10">
        <p className="font-display text-lg font-semibold leading-snug text-white line-clamp-2">
          {title}
        </p>
        <p className="mt-1 text-xs text-slate-300">BIET Davangere · 2026–2027</p>
      </div>
    </div>
  );
}
