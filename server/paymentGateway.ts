import crypto from 'crypto';

export type PaymentGatewayMode = 'MANUAL_UPI' | 'RAZORPAY' | 'CASHFREE';

export interface GatewayPublicStatus {
  mode: PaymentGatewayMode;
  manualPhonePeActive: boolean;
  manualUpiId: string;
  manualQrAsset: string;
  razorpayConfigured: boolean;
  cashfreeConfigured: boolean;
  razorpayKeyId: string | null;
  cashfreeEnv: 'SANDBOX' | 'PRODUCTION';
}

export function getGatewayStatus(): GatewayPublicStatus {
  const rawMode = String(process.env.PAYMENT_GATEWAY_MODE || 'MANUAL_UPI').trim().toUpperCase();
  const razorpayKeyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const razorpaySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const cashfreeAppId = (process.env.CASHFREE_APP_ID || '').trim();
  const cashfreeSecret = (process.env.CASHFREE_SECRET_KEY || '').trim();

  const razorpayConfigured = Boolean(razorpayKeyId && razorpaySecret);
  const cashfreeConfigured = Boolean(cashfreeAppId && cashfreeSecret);

  let mode: PaymentGatewayMode = 'MANUAL_UPI';
  if (rawMode === 'RAZORPAY' && razorpayConfigured) mode = 'RAZORPAY';
  else if (rawMode === 'CASHFREE' && cashfreeConfigured) mode = 'CASHFREE';

  return {
    mode,
    manualPhonePeActive: mode === 'MANUAL_UPI',
    manualUpiId: '9036341673@ybl',
    manualQrAsset: '/assets/phonepe-qr.png',
    razorpayConfigured,
    cashfreeConfigured,
    razorpayKeyId: mode === 'RAZORPAY' ? razorpayKeyId : null,
    cashfreeEnv:
      String(process.env.CASHFREE_ENV || 'SANDBOX').trim().toUpperCase() === 'PRODUCTION'
        ? 'PRODUCTION'
        : 'SANDBOX',
  };
}

export interface CreateOrderInput {
  orderCode: string;
  amountInr: number;
  eventTitle: string;
  registrationCode: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export async function createProviderOrder(
  provider: 'RAZORPAY' | 'CASHFREE',
  input: CreateOrderInput
): Promise<{ providerOrderId: string; paymentSessionId?: string }> {
  if (provider === 'RAZORPAY') {
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret) {
      throw new Error('Razorpay server credentials are not configured.');
    }

    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(input.amountInr * 100),
        currency: 'INR',
        receipt: input.orderCode,
        notes: {
          registration_code: input.registrationCode,
          event_title: input.eventTitle.slice(0, 64),
        },
      }),
    });
    const data = (await resp.json()) as { id?: string; error?: { description?: string } };
    if (!resp.ok || !data.id) {
      throw new Error(data.error?.description || 'Failed to create Razorpay order.');
    }
    return { providerOrderId: data.id };
  }

  // Cashfree PG v2023-08-01 Orders API
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  if (!appId || !secretKey) {
    throw new Error('Cashfree server credentials are not configured.');
  }
  const baseUrl =
    String(process.env.CASHFREE_ENV || 'SANDBOX').trim().toUpperCase() === 'PRODUCTION'
      ? 'https://api.cashfree.com/pg/orders'
      : 'https://sandbox.cashfree.com/pg/orders';

  const resp = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'x-client-id': appId,
      'x-client-secret': secretKey,
      'x-api-version': '2023-08-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      order_id: input.orderCode,
      order_amount: Number(input.amountInr.toFixed(2)),
      order_currency: 'INR',
      customer_details: {
        customer_id: input.customerId,
        customer_name: input.customerName,
        customer_email: input.customerEmail,
        customer_phone: input.customerPhone.replace(/\D/g, '').slice(-10) || '9000000000',
      },
      order_note: `${input.registrationCode} - ${input.eventTitle.slice(0, 60)}`,
    }),
  });
  const data = (await resp.json()) as {
    cf_order_id?: string;
    order_id?: string;
    payment_session_id?: string;
    message?: string;
  };
  if (!resp.ok || !data.order_id) {
    throw new Error(data.message || 'Failed to create Cashfree order.');
  }
  return {
    providerOrderId: data.order_id,
    paymentSessionId: data.payment_session_id,
  };
}

export function verifyRazorpayPaymentSignature(
  providerOrderId: string,
  providerPaymentId: string,
  signature: string
): boolean {
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keySecret || !signature) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${providerOrderId}|${providerPaymentId}`)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret || !signature) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyCashfreeWebhookSignature(
  rawBody: Buffer | string,
  timestamp: string,
  signature: string
): boolean {
  const webhookSecret = (
    process.env.CASHFREE_WEBHOOK_SECRET ||
    process.env.CASHFREE_SECRET_KEY ||
    ''
  ).trim();
  if (!webhookSecret || !timestamp || !signature) return false;
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}${bodyStr}`)
    .digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function verifyProviderPaymentServerSide(
  provider: 'RAZORPAY' | 'CASHFREE',
  providerOrderId: string,
  providerPaymentId?: string
): Promise<{ paid: boolean; amountInr: number; paymentId: string }> {
  if (provider === 'RAZORPAY') {
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret || !providerPaymentId) {
      throw new Error('Razorpay payment verification parameters missing.');
    }
    const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}`, {
      headers: { Authorization: authHeader },
    });
    const data = (await resp.json()) as {
      id?: string;
      order_id?: string;
      status?: string;
      amount?: number;
      currency?: string;
    };
    if (!resp.ok || data.order_id !== providerOrderId) {
      return { paid: false, amountInr: 0, paymentId: providerPaymentId };
    }
    const isCaptured = data.status === 'captured' && data.currency === 'INR';
    return {
      paid: isCaptured,
      amountInr: typeof data.amount === 'number' ? data.amount / 100 : 0,
      paymentId: data.id || providerPaymentId,
    };
  }

  // Cashfree server-side payment status lookup
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  if (!appId || !secretKey) {
    throw new Error('Cashfree credentials not configured.');
  }
  const baseUrl =
    String(process.env.CASHFREE_ENV || 'SANDBOX').trim().toUpperCase() === 'PRODUCTION'
      ? `https://api.cashfree.com/pg/orders/${encodeURIComponent(providerOrderId)}/payments`
      : `https://sandbox.cashfree.com/pg/orders/${encodeURIComponent(providerOrderId)}/payments`;

  const resp = await fetch(baseUrl, {
    headers: {
      'x-client-id': appId,
      'x-client-secret': secretKey,
      'x-api-version': '2023-08-01',
    },
  });
  const payments = (await resp.json()) as Array<{
    cf_payment_id?: string;
    payment_status?: string;
    payment_amount?: number;
    payment_currency?: string;
  }>;
  if (!resp.ok || !Array.isArray(payments)) {
    return { paid: false, amountInr: 0, paymentId: providerPaymentId || '' };
  }
  const success = payments.find(
    (p) => p.payment_status === 'SUCCESS' && p.payment_currency === 'INR'
  );
  return {
    paid: Boolean(success),
    amountInr: success?.payment_amount || 0,
    paymentId: String(success?.cf_payment_id || providerPaymentId || ''),
  };
}
