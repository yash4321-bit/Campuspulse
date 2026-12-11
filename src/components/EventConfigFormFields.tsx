import type { EventPaymentConfig, EventType } from '../types.ts';

export interface EventFormConfigState {
  eventType: EventType;
  unlimitedCapacity: boolean;
  maxParticipants: number;
  fee: number;
  reservationMinutes: number;
  waitlistEnabled: boolean;
  paymentConfig: EventPaymentConfig;
}

interface EventConfigFormFieldsProps {
  value: EventFormConfigState;
  onChange: (next: EventFormConfigState) => void;
}

export function createDefaultEventFormConfig(): EventFormConfigState {
  return {
    eventType: 'FREE',
    unlimitedCapacity: false,
    maxParticipants: 100,
    fee: 100,
    reservationMinutes: 15,
    waitlistEnabled: true,
    paymentConfig: {
      upi_enabled: true,
      upi_id: '9036341673@ybl',
      upi_recipient_name: 'PhonePe UPI · CampusPulse BIET',
      upi_qr_image: '/assets/phonepe-qr.png',
      bank_enabled: true,
      account_holder_name: 'Bapuji Institute of Engineering & Technology',
      bank_name: 'State Bank of India',
      account_number: '30948120541',
      ifsc_code: 'SBIN0040192',
      branch_name: 'BIET Campus Branch, Davangere',
      payment_instructions:
        'Pay the exact event fee via PhonePe UPI QR or 9036341673@ybl and enter your 12-digit UTR number (screenshot optional).',
      verification_mode: 'MANUAL_ADMIN',
    },
  };
}

export function EventConfigFormFields({ value, onChange }: EventConfigFormFieldsProps) {
  const updatePc = (patch: Partial<EventPaymentConfig>) => {
    onChange({
      ...value,
      paymentConfig: { ...value.paymentConfig, ...patch },
    });
  };

  const handleQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => updatePc({ upi_qr_image: String(reader.result || '') });
    reader.readAsDataURL(file);
  };

  return (
    <div className="sm:col-span-2 lg:col-span-3 space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Event Type & Seat Configuration
          </p>
          <p className="text-[11px] text-slate-500">
            Select Free Event for ₹0 instant tickets, or Paid Event to configure fee, capacity & UPI/Bank details.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1">
          {(['FREE', 'PAID'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() =>
                onChange({
                  ...value,
                  eventType: t,
                  unlimitedCapacity: t === 'FREE' ? value.unlimitedCapacity : false,
                })
              }
              className={`px-3.5 py-1.5 text-xs font-bold rounded-md cursor-pointer ${
                value.eventType === t
                  ? t === 'FREE'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t === 'FREE' ? 'Free Event' : 'Paid Event'}
            </button>
          ))}
        </div>
      </div>

      {value.eventType === 'FREE' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={value.unlimitedCapacity}
              onChange={(e) => onChange({ ...value, unlimitedCapacity: e.target.checked })}
              className="rounded border-slate-300"
            />
            <span>Allow Unlimited Participation</span>
          </label>

          {!value.unlimitedCapacity && (
            <div>
              <label className="block text-xs text-slate-500 mb-1">Maximum Participants</label>
              <input
                type="number"
                min={5}
                value={value.maxParticipants}
                onChange={(e) => onChange({ ...value, maxParticipants: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
            Fee: Rs. 0 (Payment settings hidden)
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Registration Fee (INR)
              </label>
              <input
                type="number"
                min={1}
                value={value.fee}
                onChange={(e) => onChange({ ...value, fee: Number(e.target.value) })}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Maximum Seats
              </label>
              <input
                type="number"
                min={1}
                value={value.maxParticipants}
                onChange={(e) => onChange({ ...value, maxParticipants: Number(e.target.value) })}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Reservation Hold (mins)
              </label>
              <input
                type="number"
                min={5}
                max={60}
                value={value.reservationMinutes}
                onChange={(e) =>
                  onChange({ ...value, reservationMinutes: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={value.waitlistEnabled}
                onChange={(e) => onChange({ ...value, waitlistEnabled: e.target.checked })}
              />
              <span>Enable Waiting List if Sold Out</span>
            </label>
          </div>

          {/* UPI Configuration */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(value.paymentConfig.upi_enabled)}
                onChange={(e) => updatePc({ upi_enabled: e.target.checked })}
              />
              <span>Enable UPI Payment</span>
            </label>
            {Boolean(value.paymentConfig.upi_enabled) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={value.paymentConfig.upi_id || ''}
                  onChange={(e) => updatePc({ upi_id: e.target.value })}
                  placeholder="UPI ID (e.g. dept@sbi)"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  value={value.paymentConfig.upi_recipient_name || ''}
                  onChange={(e) => updatePc({ upi_recipient_name: e.target.value })}
                  placeholder="Recipient Display Name"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <label className="flex items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <span className="truncate">
                    {value.paymentConfig.upi_qr_image &&
                    value.paymentConfig.upi_qr_image !== '/assets/phonepe-qr.png'
                      ? 'Custom QR Uploaded'
                      : 'Default PhonePe QR Active'}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQrUpload}
                    className="sr-only"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Bank Transfer Configuration */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(value.paymentConfig.bank_enabled)}
                onChange={(e) => updatePc({ bank_enabled: e.target.checked })}
              />
              <span>Enable Bank Transfer (NEFT / IMPS)</span>
            </label>
            {Boolean(value.paymentConfig.bank_enabled) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={value.paymentConfig.account_holder_name || ''}
                  onChange={(e) => updatePc({ account_holder_name: e.target.value })}
                  placeholder="Account Holder Name"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={value.paymentConfig.bank_name || ''}
                  onChange={(e) => updatePc({ bank_name: e.target.value })}
                  placeholder="Bank Name"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={value.paymentConfig.account_number || ''}
                  onChange={(e) => updatePc({ account_number: e.target.value })}
                  placeholder="Account Number"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  value={value.paymentConfig.ifsc_code || ''}
                  onChange={(e) => updatePc({ ifsc_code: e.target.value.toUpperCase() })}
                  placeholder="IFSC Code"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase"
                />
                <input
                  type="text"
                  value={value.paymentConfig.branch_name || ''}
                  onChange={(e) => updatePc({ branch_name: e.target.value })}
                  placeholder="Branch Name"
                  className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            )}
          </div>

          <input
            type="text"
            value={value.paymentConfig.payment_instructions || ''}
            onChange={(e) => updatePc({ payment_instructions: e.target.value })}
            placeholder="Payment instructions for participants (e.g. Mention USN in remarks)"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          />
        </div>
      )}
    </div>
  );
}
