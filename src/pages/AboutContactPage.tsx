import { useState } from 'react';
import { CheckCircle2, GraduationCap, Mail, MapPin, MessageCircle, Send } from 'lucide-react';
import { apiFetch, useToast } from '../api.ts';

const TEAM_MEMBERS = [
  { name: 'Manoj Kumar C G', role: 'Project Team Member · Dept. of ISE' },
  { name: 'Yashwanth H', role: 'Project Team Member · Dept. of ISE' },
  { name: 'Praveen Shrishail Karadiguddi', role: 'Project Team Member · Dept. of ISE' },
  { name: 'S Ganesh', role: 'Project Team Member · Dept. of ISE' },
];

const WHATSAPP_URL =
  'https://wa.me/919036341673?text=Hello%2C%20I%20would%20like%20to%20enquire%20about%20college%20events%20and%20registrations.';

export function AboutContactPage() {
  const { pushToast } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/contact', {
        method: 'POST',
        body: JSON.stringify({ name, email, subject, message }),
      });
      setSubmitted(true);
      setName('');
      setEmail('');
      setSubject('');
      setMessage('');
      pushToast('Your enquiry has been submitted.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to send message', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-16">
      {/* About Header */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-7 space-y-5">
          <p className="text-xs font-semibold text-violet-700 dark:text-violet-400">
            Academic Mini-Project · 2026–2027
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            About CampusPulse
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            CampusPulse is a centralized College Event Management and Registration Platform designed
            to simplify the planning, publishing and management of college events. The platform
            allows students to discover events, register online and track participation, while
            administrators and organizers manage participants, announce winners and analyze event
            statistics through a centralized dashboard.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                01. Key Objectives
              </h2>
              <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <li>• Centralize campus event discovery, scheduling, and registrations</li>
                <li>• Verify student identity via Google OAuth 2.0 and USN records</li>
                <li>• Automate QR ticketing, attendance verification, and PDF certificates</li>
                <li>• Publish transparent leaderboards and real-time Chart.js analytics</li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                02. Platform Architecture
              </h2>
              <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <li>• Responsive TypeScript + React SPA with Light & Dark themes</li>
                <li>• Chart.js analytics & jsPDF certificate/ticket generator</li>
                <li>• Role-based Express API with scrypt & Google OAuth verification</li>
                <li>• SQLite relational database structured for PostgreSQL migration</li>
              </ul>
            </div>
          </div>
        </div>

        {/* Institution & Academic Team */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start gap-3">
            <GraduationCap className="h-6 w-6 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Bapuji Institute of Engineering and Technology (BIET)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Davangere, Karnataka · Department of Information Science and Engineering · Academic Year 2026–2027
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Project Guide</p>
            <p className="font-display text-base font-bold text-slate-900 dark:text-white mt-0.5">
              Dr. Santhosh T
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Department of Information Science & Engineering
            </p>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Project Team</p>
            <div className="grid grid-cols-1 gap-2">
              {TEAM_MEMBERS.map((member) => (
                <div
                  key={member.name}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2.5"
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {member.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{member.role}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Contact & WhatsApp Enquiry Section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start border-t border-slate-200 dark:border-slate-800 pt-12">
        <div className="lg:col-span-5 space-y-5">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Contact & Event Enquiries
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Have questions about event schedules, team registrations, or organizer access? Reach out directly via WhatsApp or send us a message using the form.
          </p>

          <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
            <p className="flex items-center gap-2.5">
              <MapPin className="h-4 w-4 text-violet-600 shrink-0" />
              <span>BIET Campus, Shamanur Road, Davangere – 577004, Karnataka</span>
            </p>
            <p className="flex items-center gap-2.5">
              <Mail className="h-4 w-4 text-violet-600 shrink-0" />
              <span>campuspulse.ise@bietdvg.edu</span>
            </p>
          </div>

          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-3 text-sm font-semibold transition-colors"
          >
            <MessageCircle className="h-4 w-4" />
            <span>WhatsApp Enquiry: +91 9036341673</span>
          </a>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          {submitted ? (
            <div className="py-8 text-center space-y-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
              <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Message Received
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Thank you for contacting CampusPulse. Our event coordination team will review your message shortly.
              </p>
              <button
                type="button"
                onClick={() => setSubmitted(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Send Another Enquiry
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Your Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Message
                </label>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-60 cursor-pointer"
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? 'Sending...' : 'Send Enquiry'}</span>
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
