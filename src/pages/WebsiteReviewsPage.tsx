import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  MessageSquareQuote,
  Pencil,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { StarRatingDisplay, StarRatingInput } from '../components/StarRating.tsx';
import type { AppPage, WebsiteReviewItem, WebsiteReviewSummary } from '../types.ts';

interface WebsiteReviewsPageProps {
  onNavigate: (page: AppPage) => void;
}

export function WebsiteReviewsPage({ onNavigate }: WebsiteReviewsPageProps) {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [summary, setSummary] = useState<WebsiteReviewSummary>({
    averageRating: 0,
    totalApproved: 0,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  });
  const [reviews, setReviews] = useState<WebsiteReviewItem[]>([]);
  const [myReview, setMyReview] = useState<WebsiteReviewItem | null>(null);
  const [loading, setLoading] = useState(true);

  const [isEditing, setIsEditing] = useState(false);
  const [rating, setRating] = useState(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [suggestions, setSuggestions] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadWebsiteReviews = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        summary: WebsiteReviewSummary;
        reviews: WebsiteReviewItem[];
        myReview: WebsiteReviewItem | null;
      }>('/api/website-reviews');
      setSummary(
        data.summary || {
          averageRating: 0,
          totalApproved: 0,
          distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        }
      );
      setReviews(data.reviews || []);
      setMyReview(data.myReview || null);
      if (data.myReview) {
        setRating(data.myReview.rating);
        setFeedbackText(data.myReview.feedback_text);
        setSuggestions(data.myReview.suggestions || '');
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Unable to load website reviews',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadWebsiteReviews();
  }, [loadWebsiteReviews, user?.id]);

  const isGoogleStudent = Boolean(
    user &&
      user.role === 'STUDENT' &&
      (user.google_sub || user.auth_provider === 'google')
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGoogleStudent) return;

    setSubmitting(true);
    try {
      if (myReview) {
        const res = await apiFetch<{ message?: string; review?: WebsiteReviewItem }>(
          `/api/website-reviews/${myReview.id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              rating,
              feedback_text: feedbackText,
              suggestions,
            }),
          }
        );
        pushToast(
          res.message || 'Your website review was updated and sent for admin approval.',
          'success'
        );
        setIsEditing(false);
      } else {
        const res = await apiFetch<{ message?: string; review?: WebsiteReviewItem }>(
          '/api/website-reviews',
          {
            method: 'POST',
            body: JSON.stringify({
              rating,
              feedback_text: feedbackText,
              suggestions,
            }),
          }
        );
        pushToast(
          res.message || 'Thank you! Your website review is awaiting admin approval.',
          'success'
        );
      }
      await loadWebsiteReviews();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save website review', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400">
            System 2 · CampusPulse Platform Experience
          </p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Website Reviews & Student Testimonials
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Overall ratings and suggestions for the CampusPulse platform (navigation, Google Sign-In, UPI checkout, QR passes, and speed). Website ratings are completely separate from individual event ratings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('event-reviews')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-violet-500 cursor-pointer whitespace-nowrap self-start md:self-auto"
        >
          <span>View Event-Wise Reviews</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Top Grid: Rating Summary + Submission / Edit Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Platform Rating Breakdown */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Overall CampusPulse Rating
            </p>
            <div className="mt-2 flex items-baseline gap-3">
              <span className="font-display text-5xl font-extrabold tabular-nums text-slate-900 dark:text-white">
                {summary.totalApproved > 0 ? summary.averageRating.toFixed(1) : '—'}
              </span>
              <div className="space-y-1">
                <StarRatingDisplay
                  rating={summary.averageRating}
                  size="md"
                  showNumeric={false}
                  emptyLabel=""
                />
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Based on {summary.totalApproved} approved student review
                  {summary.totalApproved === 1 ? '' : 's'}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
            {([5, 4, 3, 2, 1] as const).map((star) => {
              const count = summary.distribution[star] || 0;
              const pct =
                summary.totalApproved > 0 ? Math.round((count / summary.totalApproved) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="w-10 font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                    {star} ★
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-8 text-right font-mono text-slate-500 tabular-nums">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Submission / Edit Panel */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Rate the CampusPulse Website
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                One review per Google student account. Reviews publish after admin moderation.
              </p>
            </div>
          </div>

          {!user ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-5 space-y-4">
              <p className="text-sm text-slate-700 dark:text-slate-300">
                Sign in with your verified Google student account to submit your rating and suggestions for CampusPulse.
              </p>
              <GoogleSignInButton
                label="Continue with Google to Rate Website"
                onSuccess={() => void loadWebsiteReviews()}
              />
            </div>
          ) : !isGoogleStudent && user.role === 'STUDENT' ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-4">
              <p className="text-sm text-amber-900 dark:text-amber-200">
                Signed in as {user.email}. Please link/sign in with Google so each review is tied to one verified Google account.
              </p>
              <GoogleSignInButton
                label="Verify with Google to Submit Review"
                onSuccess={() => void loadWebsiteReviews()}
              />
            </div>
          ) : user.role !== 'STUDENT' ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Website ratings are collected from verified student Google accounts.
              </p>
              {user.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Open Website Review Moderation
                </button>
              )}
            </div>
          ) : myReview && !isEditing ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {myReview.moderation_status === 'APPROVED' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Approved & Published
                    </span>
                  ) : myReview.moderation_status === 'REJECTED' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                      <XCircle className="h-4 w-4" />
                      Not Approved
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <Clock className="h-4 w-4" />
                      Pending Admin Approval
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setRating(myReview.rating);
                    setFeedbackText(myReview.feedback_text);
                    setSuggestions(myReview.suggestions || '');
                    setIsEditing(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-violet-500 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit My Review</span>
                </button>
              </div>

              <StarRatingDisplay rating={myReview.rating} size="md" />
              <p className="text-sm text-slate-700 dark:text-slate-200">{myReview.feedback_text}</p>
              {myReview.suggestions && (
                <p className="text-xs text-slate-500">
                  Suggestion: {myReview.suggestions}
                </p>
              )}
              {myReview.moderation_reason && (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  Moderator Note: {myReview.moderation_reason}
                </p>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/25 px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    Posting as {user.name} ({user.email})
                  </span>
                </div>
                {isEditing && (
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <StarRatingInput
                label="Overall Website Rating (1–5 Stars)"
                value={rating}
                onChange={setRating}
                size="lg"
              />

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Platform Experience & Feedback
                </label>
                <textarea
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  rows={3}
                  required
                  minLength={5}
                  placeholder="How smooth was browsing events, Google Sign-In, UPI registration, or viewing tickets?"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Improvement Suggestions (Optional)
                </label>
                <input
                  type="text"
                  value={suggestions}
                  onChange={(e) => setSuggestions(e.target.value)}
                  placeholder="Features or UI improvements you would like on CampusPulse..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting
                  ? 'Submitting...'
                  : myReview
                    ? 'Save Updated Website Review'
                    : 'Submit Website Review'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Approved Testimonials Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Approved Student Testimonials ({summary.totalApproved})
          </h2>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-44 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : reviews.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
            <MessageSquareQuote className="h-8 w-8 mx-auto text-slate-400" />
            <p className="font-display text-base font-bold text-slate-900 dark:text-white">
              No approved website reviews yet
            </p>
            <p className="text-xs text-slate-500">
              Be the first Google-authenticated student to share your experience with CampusPulse.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {reviews.map((rev) => (
              <article
                key={rev.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <StarRatingDisplay rating={rev.rating} size="sm" />
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {(rev.updated_at || rev.created_at).slice(0, 10)}
                    </span>
                  </div>

                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                    “{rev.feedback_text}”
                  </p>

                  {rev.suggestions && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2 border border-slate-100 dark:border-slate-800">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Suggestion:
                      </span>{' '}
                      {rev.suggestions}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  {rev.reviewer_avatar ? (
                    <img
                      src={rev.reviewer_avatar}
                      alt={rev.reviewer_name || 'Student'}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <span className="h-8 w-8 rounded-full bg-slate-900 dark:bg-violet-700 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {(rev.reviewer_name || 'S').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {rev.reviewer_name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {rev.reviewer_department || 'BIET Student'}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
