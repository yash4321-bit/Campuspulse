import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calendar, CheckCircle2, MessageSquareText, Pencil, Search, Star } from 'lucide-react';
import { apiFetch, useAuth, useToast } from '../api.ts';
import { StarRatingDisplay, StarRatingInput } from '../components/StarRating.tsx';
import type { AppPage, EventReviewSummary, FeedbackItem } from '../types.ts';

interface EventReviewsPageProps {
  onNavigate: (page: AppPage, opts?: { eventId?: number }) => void;
}

interface EligibleEventEntry {
  event_id: number;
  event_title: string;
  event_date: string;
  existing_review_id: number | null;
  existing_rating: number | null;
  existing_comments: string | null;
  existing_suggestions: string | null;
  existing_moderation_status: string | null;
}

export function EventReviewsPage({ onNavigate }: EventReviewsPageProps) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [events, setEvents] = useState<EventReviewSummary[]>([]);
  const [reviews, setReviews] = useState<FeedbackItem[]>([]);
  const [eligibleEvents, setEligibleEvents] = useState<EligibleEventEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [minStars, setMinStars] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  // Quick review/edit composer state for eligible participants
  const [activeEventId, setActiveEventId] = useState<number | null>(null);
  const [formRating, setFormRating] = useState(5);
  const [formOrgRating, setFormOrgRating] = useState(5);
  const [formComments, setFormComments] = useState('');
  const [formSuggestions, setFormSuggestions] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        events: EventReviewSummary[];
        reviews: FeedbackItem[];
        eligibleEvents: EligibleEventEntry[];
      }>('/api/event-reviews');
      setEvents(data.events || []);
      setReviews(data.reviews || []);
      setEligibleEvents(data.eligibleEvents || []);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to load event reviews', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadData();
  }, [loadData, user?.id]);

  const startCompose = (entry: EligibleEventEntry) => {
    setActiveEventId(entry.event_id);
    setFormRating(entry.existing_rating || 5);
    setFormOrgRating(entry.existing_rating || 5);
    setFormComments(entry.existing_comments || '');
    setFormSuggestions(entry.existing_suggestions || '');
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEventId) return;
    const entry = eligibleEvents.find((x) => x.event_id === activeEventId);
    if (!entry) return;

    setSubmitting(true);
    try {
      const isEdit = Boolean(entry.existing_review_id);
      await apiFetch(`/api/events/${activeEventId}/feedback`, {
        method: isEdit ? 'PUT' : 'POST',
        body: JSON.stringify({
          rating: formRating,
          organization_rating: formOrgRating,
          comments: formComments,
          suggestions: formSuggestions,
        }),
      });
      pushToast(
        isEdit
          ? 'Your event review has been updated.'
          : 'Thank you! Your event review is now published.',
        'success'
      );
      setActiveEventId(null);
      await loadData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save review', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredReviews = useMemo(() => {
    return reviews.filter((rev) => {
      if (selectedEventId !== 'ALL' && rev.event_id !== Number(selectedEventId)) return false;
      if (minStars !== 'ALL' && rev.rating < Number(minStars)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${rev.event_title || ''} ${rev.reviewer_name || ''} ${rev.comments || ''} ${rev.suggestions || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reviews, selectedEventId, minStars, search]);

  const reviewedEvents = useMemo(
    () => events.filter((e) => e.status === 'Completed' || e.review_count > 0),
    [events]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400">
            System 1 · Verified Participant Ratings
          </p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Event-Wise Reviews & Feedback
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Ratings submitted exclusively by students with confirmed registrations who attended completed BIET campus events. Event ratings are kept completely separate from overall platform ratings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('website-reviews')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-violet-500 cursor-pointer whitespace-nowrap self-start md:self-auto"
        >
          <span>View Website Reviews</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Eligible Attended Events Composer for Signed-In Students */}
      {user && eligibleEvents.length > 0 && (
        <section className="rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Your Attended Completed Events
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Your attendance is verified for the following completed events. Submit or edit your review (one review per event).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {eligibleEvents.map((item) => (
              <div
                key={item.event_id}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {item.event_title}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{item.event_date}</p>
                  {item.existing_review_id && (
                    <div className="mt-2">
                      <StarRatingDisplay rating={item.existing_rating} size="xs" />
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {item.existing_moderation_status === 'HIDDEN' ? (
                    <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      Hidden by Admin
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startCompose(item)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>{item.existing_review_id ? 'Edit My Review' : 'Write Review'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: item.event_id })}
                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Event Page
                  </button>
                </div>
              </div>
            ))}
          </div>

          {activeEventId !== null && (
            <form
              onSubmit={handleSubmitReview}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {eligibleEvents.find((e) => e.event_id === activeEventId)?.existing_review_id
                    ? 'Edit Event Review'
                    : 'Submit Event Review'}{' '}
                  · {eligibleEvents.find((e) => e.event_id === activeEventId)?.event_title}
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveEventId(null)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <StarRatingInput
                  label="Event Rating (1–5 Stars)"
                  value={formRating}
                  onChange={setFormRating}
                />
                <StarRatingInput
                  label="Organization & Logistics (1–5 Stars)"
                  value={formOrgRating}
                  onChange={setFormOrgRating}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Your Review
                </label>
                <textarea
                  value={formComments}
                  onChange={(e) => setFormComments(e.target.value)}
                  rows={3}
                  required
                  minLength={5}
                  placeholder="Share what stood out in this event..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Suggestions for Future Editions (Optional)
                </label>
                <input
                  type="text"
                  value={formSuggestions}
                  onChange={(e) => setFormSuggestions(e.target.value)}
                  placeholder="Any improvement ideas for organizers..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {submitting
                  ? 'Saving Review...'
                  : eligibleEvents.find((e) => e.event_id === activeEventId)?.existing_review_id
                    ? 'Update Event Review'
                    : 'Publish Event Review'}
              </button>
            </form>
          )}
        </section>
      )}

      {/* Per-Event Average Ratings Summary */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Event Rating Overview
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {reviewedEvents.length} completed / reviewed event{reviewedEvents.length === 1 ? '' : 's'}
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {events.map((ev) => (
              <div
                key={ev.id}
                className={`rounded-xl border p-4 bg-white dark:bg-slate-900 flex flex-col justify-between gap-3 transition-colors ${
                  selectedEventId === String(ev.id)
                    ? 'border-violet-600 dark:border-violet-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-violet-700 dark:text-violet-400 truncate">
                      {ev.category_name}
                    </span>
                    <span className="shrink-0">{ev.status}</span>
                  </div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                    {ev.title}
                  </h3>
                  <StarRatingDisplay
                    rating={ev.avg_rating}
                    count={ev.review_count}
                    emptyLabel={
                      ev.status === 'Completed'
                        ? 'No reviews yet'
                        : 'Reviews unlock after completion'
                    }
                  />
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedEventId((prev) =>
                        prev === String(ev.id) ? 'ALL' : String(ev.id)
                      )
                    }
                    className="font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                  >
                    {selectedEventId === String(ev.id)
                      ? 'Show All Events'
                      : `Filter Reviews (${ev.review_count})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: ev.id })}
                    className="font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Open Event →
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Filter Bar + Approved Event Reviews Feed */}
      <section className="space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student, event, or feedback..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <select
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="ALL">All Events ({reviews.length} reviews)</option>
            {events.map((ev) => (
              <option key={ev.id} value={String(ev.id)}>
                {ev.title} ({ev.review_count})
              </option>
            ))}
          </select>

          <select
            value={minStars}
            onChange={(e) => setMinStars(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="ALL">All Star Ratings</option>
            <option value="5">5 Stars Only</option>
            <option value="4">4+ Stars</option>
            <option value="3">3+ Stars</option>
          </select>
        </div>

        {filteredReviews.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
            <MessageSquareText className="h-8 w-8 mx-auto text-slate-400" />
            <p className="font-display text-base font-bold text-slate-900 dark:text-white">
              No matching event reviews found
            </p>
            <p className="text-xs text-slate-500">
              Only approved reviews from confirmed participants who attended completed events are shown here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredReviews.map((rev) => (
              <article
                key={rev.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {rev.reviewer_avatar ? (
                      <img
                        src={rev.reviewer_avatar}
                        alt={rev.reviewer_name || 'Student'}
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <span className="h-9 w-9 rounded-full bg-violet-700 text-white flex items-center justify-center text-xs font-bold shrink-0">
                        {(rev.reviewer_name || 'S').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {rev.reviewer_name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {rev.reviewer_department || 'BIET Student'}
                      </p>
                    </div>
                  </div>
                  <StarRatingDisplay rating={rev.rating} size="sm" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onNavigate('event-detail', { eventId: rev.event_id })}
                    className="font-semibold text-violet-700 dark:text-violet-400 hover:underline cursor-pointer text-left"
                  >
                    {rev.event_title}
                  </button>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="h-3 w-3" />
                    Verified Attendee
                  </span>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {rev.comments}
                </p>

                {rev.suggestions && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2 border border-slate-100 dark:border-slate-800">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Suggestion:
                    </span>{' '}
                    {rev.suggestions}
                  </p>
                )}

                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Calendar className="h-3 w-3" />
                    {(rev.updated_at || rev.created_at).slice(0, 10)}
                    {rev.updated_at && rev.updated_at !== rev.created_at ? ' (Edited)' : ''}
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Star className="h-3 w-3 text-amber-500" />
                    Org: {rev.organization_rating}/5
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
