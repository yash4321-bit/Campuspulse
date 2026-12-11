import { useState } from 'react';
import { Star } from 'lucide-react';

interface StarRatingDisplayProps {
  rating?: number | null;
  count?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showNumeric?: boolean;
  emptyLabel?: string;
}

const SIZE_CLASSES = {
  xs: 'h-3 w-3',
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
  lg: 'h-5 w-5',
};

export function StarRatingDisplay({
  rating,
  count,
  size = 'sm',
  showNumeric = true,
  emptyLabel = 'No reviews yet',
}: StarRatingDisplayProps) {
  const numericRating = typeof rating === 'number' && Number.isFinite(rating) ? rating : 0;
  const hasRatings = numericRating > 0 && (count === undefined || count > 0);
  const iconCls = SIZE_CLASSES[size];

  if (!hasRatings && emptyLabel) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500">
        <Star className={`${iconCls} text-slate-300 dark:text-slate-700`} />
        <span>{emptyLabel}</span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5"
      aria-label={`Rated ${numericRating.toFixed(1)} out of 5${count !== undefined ? ` from ${count} reviews` : ''}`}
    >
      <span className="inline-flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = numericRating >= star - 0.25;
          return (
            <Star
              key={star}
              className={`${iconCls} ${
                filled
                  ? 'fill-amber-400 text-amber-500'
                  : 'text-slate-300 dark:text-slate-700'
              }`}
            />
          );
        })}
      </span>
      {showNumeric && (
        <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
          {numericRating.toFixed(1)}
          {count !== undefined && (
            <span className="font-sans font-normal text-slate-500 dark:text-slate-400">
              {' '}
              ({count})
            </span>
          )}
        </span>
      )}
    </span>
  );
}

interface StarRatingInputProps {
  value: number;
  onChange: (rating: number) => void;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs Improvement',
  2: 'Fair',
  3: 'Good',
  4: 'Very Good',
  5: 'Excellent',
};

export function StarRatingInput({
  value,
  onChange,
  label,
  size = 'md',
}: StarRatingInputProps) {
  const [hover, setHover] = useState<number | null>(null);
  const active = hover ?? value;
  const iconCls = SIZE_CLASSES[size];

  return (
    <div className="space-y-1">
      {label && (
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          {label}
        </span>
      )}
      <div className="inline-flex items-center gap-2">
        <div
          className="inline-flex items-center gap-1"
          onMouseLeave={() => setHover(null)}
          role="radiogroup"
          aria-label={label || 'Star rating'}
        >
          {[1, 2, 3, 4, 5].map((star) => {
            const isSelected = star <= active;
            return (
              <button
                key={star}
                type="button"
                role="radio"
                aria-checked={value === star}
                aria-label={`${star} star${star > 1 ? 's' : ''} — ${RATING_LABELS[star]}`}
                onMouseEnter={() => setHover(star)}
                onClick={() => onChange(star)}
                className="p-0.5 rounded transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-violet-500 cursor-pointer"
              >
                <Star
                  className={`${iconCls} transition-colors ${
                    isSelected
                      ? 'fill-amber-400 text-amber-500'
                      : 'text-slate-300 dark:text-slate-700 hover:text-amber-300'
                  }`}
                />
              </button>
            );
          })}
        </div>
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
          {active} / 5 · {RATING_LABELS[active] || 'Select'}
        </span>
      </div>
    </div>
  );
}
