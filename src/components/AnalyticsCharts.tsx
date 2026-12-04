import { useEffect, useRef } from 'react';
import {
  Chart,
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

interface AnalyticsChartsProps {
  eventWise: Array<{ title: string; count: number }>;
  categoryWise: Array<{ category: string; registrations: number; events: number }>;
  monthlyTrend: Array<{ month: string; events: number; registrations: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  freeVsPaid?: Array<{ label: string; count: number }>;
  eventWiseRevenue?: Array<{ title: string; revenue: number; verified_count: number }>;
  paymentMethodDistribution?: Array<{ method: string; count: number; verified_amount: number }>;
  paymentVerificationStatus?: Array<{ status: string; count: number }>;
}

export function AnalyticsCharts({
  eventWise,
  categoryWise,
  monthlyTrend,
  statusBreakdown,
  freeVsPaid,
  eventWiseRevenue,
  paymentMethodDistribution,
  paymentVerificationStatus,
}: AnalyticsChartsProps) {
  const eventCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const categoryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const monthlyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const freePaidCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const revenueCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const methodCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const verifyCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const charts: Chart[] = [];

    if (eventCanvasRef.current) {
      charts.push(
        new Chart(eventCanvasRef.current, {
          type: 'bar',
          data: {
            labels: eventWise.map((e) =>
              e.title.length > 20 ? `${e.title.slice(0, 18)}…` : e.title
            ),
            datasets: [
              {
                label: 'Registrations',
                data: eventWise.map((e) => e.count),
                backgroundColor: '#6D28D9',
                borderRadius: 6,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { beginAtZero: true, ticks: { precision: 0 } },
              x: { grid: { display: false } },
            },
          },
        })
      );
    }

    if (categoryCanvasRef.current) {
      charts.push(
        new Chart(categoryCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: categoryWise.map((c) => c.category),
            datasets: [
              {
                data: categoryWise.map((c) => c.registrations),
                backgroundColor: [
                  '#0F172A',
                  '#6D28D9',
                  '#2563EB',
                  '#0891B2',
                  '#059669',
                  '#D97706',
                  '#4F46E5',
                  '#64748B',
                  '#7C3AED',
                ],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                position: 'right',
                labels: { boxWidth: 10, font: { size: 11 } },
              },
            },
          },
        })
      );
    }

    if (monthlyCanvasRef.current) {
      charts.push(
        new Chart(monthlyCanvasRef.current, {
          type: 'line',
          data: {
            labels: monthlyTrend.map((m) => m.month),
            datasets: [
              {
                label: 'Registrations',
                data: monthlyTrend.map((m) => m.registrations),
                borderColor: '#6D28D9',
                backgroundColor: 'rgba(109, 40, 217, 0.12)',
                fill: true,
                tension: 0.3,
              },
              {
                label: 'Events Hosted',
                data: monthlyTrend.map((m) => m.events),
                borderColor: '#0F172A',
                backgroundColor: 'transparent',
                tension: 0.3,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              y: { beginAtZero: true, ticks: { precision: 0 } },
            },
          },
        })
      );
    }

    if (statusCanvasRef.current) {
      charts.push(
        new Chart(statusCanvasRef.current, {
          type: 'bar',
          data: {
            labels: statusBreakdown.map((s) => s.status),
            datasets: [
              {
                label: 'Events',
                data: statusBreakdown.map((s) => s.count),
                backgroundColor: ['#0F172A', '#6D28D9', '#059669', '#D97706', '#64748B', '#DC2626'],
                borderRadius: 6,
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { beginAtZero: true, ticks: { precision: 0 } },
            },
          },
        })
      );
    }

    if (freePaidCanvasRef.current && freeVsPaid) {
      charts.push(
        new Chart(freePaidCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: freeVsPaid.map((d) => d.label),
            datasets: [
              {
                data: freeVsPaid.map((d) => d.count),
                backgroundColor: ['#059669', '#D97706'],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' } },
          },
        })
      );
    }

    if (revenueCanvasRef.current && eventWiseRevenue) {
      charts.push(
        new Chart(revenueCanvasRef.current, {
          type: 'bar',
          data: {
            labels: eventWiseRevenue.map((e) =>
              e.title.length > 20 ? `${e.title.slice(0, 18)}…` : e.title
            ),
            datasets: [
              {
                label: 'Verified Revenue (Rs.)',
                data: eventWiseRevenue.map((e) => e.revenue),
                backgroundColor: '#059669',
                borderRadius: 6,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { beginAtZero: true },
              x: { grid: { display: false } },
            },
          },
        })
      );
    }

    if (methodCanvasRef.current && paymentMethodDistribution) {
      charts.push(
        new Chart(methodCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: paymentMethodDistribution.map((m) =>
              m.method === 'UPI' ? 'UPI Transfer' : 'Bank Transfer'
            ),
            datasets: [
              {
                data: paymentMethodDistribution.map((m) => m.count),
                backgroundColor: ['#6D28D9', '#0F172A'],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' } },
          },
        })
      );
    }

    if (verifyCanvasRef.current && paymentVerificationStatus) {
      charts.push(
        new Chart(verifyCanvasRef.current, {
          type: 'bar',
          data: {
            labels: paymentVerificationStatus.map((v) => v.status),
            datasets: [
              {
                label: 'Payments',
                data: paymentVerificationStatus.map((v) => v.count),
                backgroundColor: paymentVerificationStatus.map((v) =>
                  v.status === 'VERIFIED'
                    ? '#059669'
                    : v.status === 'REJECTED'
                      ? '#DC2626'
                      : v.status === 'SUBMITTED'
                        ? '#D97706'
                        : '#64748B'
                ),
                borderRadius: 6,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { beginAtZero: true, ticks: { precision: 0 } },
            },
          },
        })
      );
    }

    return () => {
      charts.forEach((c) => c.destroy());
    };
  }, [
    eventWise,
    categoryWise,
    monthlyTrend,
    statusBreakdown,
    freeVsPaid,
    eventWiseRevenue,
    paymentMethodDistribution,
    paymentVerificationStatus,
  ]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
          Event-Wise Registration Count
        </h4>
        <div className="h-64">
          <canvas ref={eventCanvasRef} />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
          Category-Wise Participation
        </h4>
        <div className="h-64">
          <canvas ref={categoryCanvasRef} />
        </div>
      </div>

      {freeVsPaid && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
            Free vs Paid Confirmed Registrations
          </h4>
          <div className="h-64">
            <canvas ref={freePaidCanvasRef} />
          </div>
        </div>
      )}

      {eventWiseRevenue && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
            Event-Wise Collected Revenue (Verified Only)
          </h4>
          <div className="h-64">
            <canvas ref={revenueCanvasRef} />
          </div>
        </div>
      )}

      {paymentMethodDistribution && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
            Payment Method Distribution
          </h4>
          <div className="h-64">
            <canvas ref={methodCanvasRef} />
          </div>
        </div>
      )}

      {paymentVerificationStatus && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
            Payment Verification Status Breakdown
          </h4>
          <div className="h-64">
            <canvas ref={verifyCanvasRef} />
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
          Monthly Event & Participation Trend
        </h4>
        <div className="h-64">
          <canvas ref={monthlyCanvasRef} />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4">
          Event Lifecycle Status Breakdown
        </h4>
        <div className="h-64">
          <canvas ref={statusCanvasRef} />
        </div>
      </div>
    </div>
  );
}
