import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { CertificateRecord, PaymentRecord, Registration } from '../types.ts';

export async function downloadTicketPdf(reg: Registration): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });

  // Navy header band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 148, 34, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('CampusPulse — BIET Davangere', 12, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Official Digital Event Pass & QR Entry Ticket', 12, 22);
  doc.text('Dept. of Information Science & Engineering', 12, 27);

  // Ticket Border
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(10, 42, 128, 156, 3, 3);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const titleLines = doc.splitTextToSize(reg.event_title || 'Campus Event', 114);
  doc.text(titleLines, 16, 53);

  let y = 53 + titleLines.length * 6 + 4;
  doc.setDrawColor(226, 232, 240);
  doc.line(16, y, 132, y);
  y += 8;

  const details: Array<[string, string]> = [
    ['Ticket ID', reg.registration_code],
    ['Student Name', reg.student_name],
    ['USN', reg.usn],
    ['Department', reg.department],
    ['Semester', reg.semester],
    ['Mode', reg.participation_mode === 'TEAM' ? `Team (${reg.team_name || 'N/A'})` : 'Individual'],
    ['Event Date', `${reg.event_date || ''} · ${reg.start_time || ''}`],
    ['Venue', reg.venue || 'BIET Campus'],
    ['Status', reg.status],
    [
      'Fee / Payment',
      reg.event_type === 'PAID'
        ? `Rs. ${reg.registration_fee || 0} (${reg.payment_status})`
        : 'Free Event',
    ],
  ];

  doc.setFontSize(9.5);
  for (const [label, val] of details) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(`${label}:`, 16, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(String(val), 80);
    doc.text(wrapped, 48, y);
    y += Math.max(6, wrapped.length * 4.8);
  }

  const qrPayload = JSON.stringify({ code: reg.registration_code, sig: reg.qr_secret });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 240, margin: 1 });
  doc.addImage(qrDataUrl, 'PNG', 52, 144, 42, 42);

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Present this QR pass at the event check-in desk.', 74, 192, { align: 'center' });

  doc.save(`${reg.registration_code}-ticket.pdf`);
}

export async function downloadPaymentReceiptPdf(payment: PaymentRecord): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });

  // Navy header
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 148, 34, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('CampusPulse — Official Payment Receipt', 12, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Bapuji Institute of Engineering & Technology (BIET), Davangere', 12, 21);
  doc.text('Department of Information Science & Engineering', 12, 26);

  // Verification Ribbon
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(12, 40, 124, 12, 2, 2, 'FD');
  doc.setTextColor(6, 95, 70);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`VERIFIED PAYMENT RECEIPT · RCP-${String(payment.id).padStart(5, '0')}`, 74, 47.5, {
    align: 'center',
  });

  // Details Card
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(12, 58, 124, 96, 3, 3);

  let y = 68;
  const rows: Array<[string, string]> = [
    [
      'Submission ID',
      payment.payment_submission_id || `CP-PAY-${String(payment.id).padStart(6, '0')}`,
    ],
    ['Registration ID', payment.registration_code || `#${payment.registration_id}`],
    ['Event Name', payment.event_title || 'Campus Event'],
    ['Event Date', payment.event_date || '—'],
    ['Participant', payment.student_name || 'Student'],
    ['USN & Dept', `${payment.usn || '—'} · ${payment.department || '—'}`],
    [
      'Payment Method',
      payment.payment_method === 'UPI' ? 'PhonePe / UPI Transfer' : 'Bank Transfer (NEFT/IMPS)',
    ],
    ['UTR / Reference', payment.transaction_reference],
    ['Amount Paid', `Rs. ${payment.amount.toFixed(2)}`],
    ['Verified At', payment.verified_at || payment.submitted_at],
    ['Verified By', payment.verified_by_name || 'CampusPulse Administrator'],
  ];

  doc.setFontSize(9);
  for (const [label, value] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(`${label}:`, 17, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(String(value), 74);
    doc.text(lines, 56, y);
    y += Math.max(7, lines.length * 4.8);
  }

  const qrPayload = JSON.stringify({
    receipt: `RCP-${payment.id}`,
    reg: payment.registration_code,
    utr: payment.transaction_reference,
    amount: payment.amount,
    status: payment.verification_status,
  });
  const qrUrl = await QRCode.toDataURL(qrPayload, { width: 180, margin: 1 });
  doc.addImage(qrUrl, 'PNG', 16, 162, 26, 26);

  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('Digitally verified by BIET CampusPulse Fee Verification Desk.', 48, 172);
  doc.text('Non-refundable except on official event cancellation.', 48, 178);
  if (payment.is_demo === 1) {
    doc.text('SAMPLE ACADEMIC DEMO RECEIPT', 48, 184);
  }

  doc.save(`${payment.registration_code || `receipt-${payment.id}`}-receipt.pdf`);
}

export async function downloadCertificatePdf(cert: CertificateRecord): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const w = 297;
  const h = 210;

  doc.setFillColor(252, 252, 253);
  doc.rect(0, 0, w, h, 'F');

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1.6);
  doc.rect(10, 10, w - 20, h - 20);

  doc.setDrawColor(109, 40, 217);
  doc.setLineWidth(0.5);
  doc.rect(14, 14, w - 28, h - 28);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('BAPUJI INSTITUTE OF ENGINEERING AND TECHNOLOGY (BIET)', w / 2, 30, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('Davangere, Karnataka · Department of Information Science & Engineering · CampusPulse', w / 2, 37, {
    align: 'center',
  });

  doc.setTextColor(109, 40, 217);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  const heading =
    cert.certificate_type === 'PARTICIPATION'
      ? 'CERTIFICATE OF PARTICIPATION'
      : 'CERTIFICATE OF ACHIEVEMENT';
  doc.text(heading, w / 2, 58, { align: 'center' });

  doc.setDrawColor(203, 213, 225);
  doc.line(70, 64, w - 70, 64);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text('This is to certify that', w / 2, 78, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text(cert.student_name, w / 2, 92, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text(`USN: ${cert.usn}  ·  Department of ${cert.department}`, w / 2, 101, { align: 'center' });

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(12);
  const bodyText =
    cert.certificate_type === 'PARTICIPATION'
      ? `has actively participated in "${cert.event_title}" held on ${cert.event_date} at BIET Davangere.`
      : `has achieved ${cert.achievement_text} in "${cert.event_title}" held on ${cert.event_date} at BIET Davangere.`;
  const lines = doc.splitTextToSize(bodyText, 215);
  doc.text(lines, w / 2, 117, { align: 'center' });

  const qrDataUrl = await QRCode.toDataURL(
    JSON.stringify({ certificate_code: cert.certificate_code, usn: cert.usn }),
    { width: 160, margin: 1 }
  );
  doc.addImage(qrDataUrl, 'PNG', 26, 148, 28, 28);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Certificate ID: ${cert.certificate_code}`, 26, 181);
  if (cert.is_demo === 1) {
    doc.text('DEMO SAMPLE CERTIFICATE', 26, 186);
  }

  doc.setDrawColor(100, 116, 139);
  doc.line(115, 168, 175, 168);
  doc.line(205, 168, 265, 168);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Dr. Santhosh T', 145, 174, { align: 'center' });
  doc.text('Head of Department / Principal', 235, 174, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Project Guide & Coordinator, ISE', 145, 179, { align: 'center' });
  doc.text('BIET, Davangere', 235, 179, { align: 'center' });

  doc.save(`${cert.certificate_code}.pdf`);
}

export function downloadAdminAnalyticsPdf(stats: {
  totalStudents: number;
  totalOrganizers: number;
  totalEvents: number;
  totalFreeEvents?: number;
  totalPaidEvents?: number;
  activeEvents: number;
  completedEvents: number;
  totalRegistrations: number;
  totalFreeRegistrations?: number;
  totalPaidRegistrations?: number;
  totalVerifiedPayments?: number;
  pendingPaymentVerifications?: number;
  rejectedPayments?: number;
  totalCollectedRevenue?: number;
  totalWinners: number;
  eventWise: Array<{ title: string; count: number }>;
  categoryWise: Array<{ category: string; registrations: number; events: number }>;
  eventWiseRevenue?: Array<{ title: string; revenue: number; verified_count: number }>;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('CampusPulse — BIET Event & Revenue Analytics Report', 14, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Generated: ${new Date().toLocaleString()} · BIET Davangere (Academic Year 2026–2027)`, 14, 22);

  let y = 42;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Platform & Revenue Summary', 14, y);
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const summaryLines = [
    `Total Events: ${stats.totalEvents} (Free: ${stats.totalFreeEvents ?? 0}, Paid: ${stats.totalPaidEvents ?? 0} | Active: ${stats.activeEvents}, Completed: ${stats.completedEvents})`,
    `Confirmed Registrations: ${stats.totalRegistrations} (Free: ${stats.totalFreeRegistrations ?? 0}, Paid: ${stats.totalPaidRegistrations ?? 0})`,
    `Registered Students: ${stats.totalStudents} · Event Organizers: ${stats.totalOrganizers} · Winners: ${stats.totalWinners}`,
    `Payments: Verified ${stats.totalVerifiedPayments ?? 0} · Pending Review ${stats.pendingPaymentVerifications ?? 0} · Rejected ${stats.rejectedPayments ?? 0}`,
    `Total Collected Revenue (Verified Only): Rs. ${(stats.totalCollectedRevenue ?? 0).toLocaleString('en-IN')}`,
  ];
  for (const line of summaryLines) {
    doc.text(line, 14, y);
    y += 6.5;
  }

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Event-Wise Registrations', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  for (const ev of stats.eventWise) {
    doc.text(`• ${ev.title}`, 16, y);
    doc.text(String(ev.count), 190, y, { align: 'right' });
    y += 5.5;
  }

  if (stats.eventWiseRevenue && stats.eventWiseRevenue.length > 0) {
    y += 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Paid Event Revenue Breakdown', 14, y);
    y += 7;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    for (const r of stats.eventWiseRevenue) {
      doc.text(`• ${r.title} (${r.verified_count} verified)`, 16, y);
      doc.text(`Rs. ${r.revenue.toLocaleString('en-IN')}`, 190, y, { align: 'right' });
      y += 5.5;
    }
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Category-Wise Participation', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  for (const cat of stats.categoryWise) {
    doc.text(`• ${cat.category} (${cat.events} events)`, 16, y);
    doc.text(`${cat.registrations} registrations`, 190, y, { align: 'right' });
    y += 5.5;
  }

  doc.save('campuspulse-analytics-report.pdf');
}
