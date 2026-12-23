import type { Config, Context } from '@netlify/functions';
import { eq } from 'drizzle-orm';
import { getDb } from '../../db';
import { invoices } from '../../db/schema';
import { HttpError, json, respondToError } from '../lib/http';
import { findAttempt, isPaymentReference, paymentKey, validPaystackSignature, verifyPayment } from '../lib/paystack';

export const config: Config = { path: '/api/paystack/webhook' };

export default async function handler(request: Request, context: Context) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  try {
    const key = paymentKey(context.deploy.context);
    if (!key) throw new HttpError(503, 'Paystack is unavailable.');
    const raw = await request.text();
    if (raw.length > 128_000) throw new HttpError(413, 'The webhook is too large.');
    if (!validPaystackSignature(raw, request.headers.get('x-paystack-signature'), key)) {
      throw new HttpError(401, 'Invalid webhook signature.');
    }
    let event;
    try { event = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid webhook payload.'); }
    if (event?.event !== 'charge.success' || !isPaymentReference(event.data?.reference)) return json({ received: true });
    const attempt = await findAttempt(event.data.reference);
    if (!attempt) return json({ received: true });
    const [invoice] = await getDb().select().from(invoices).where(eq(invoices.id, attempt.invoiceId));
    if (!invoice) throw new HttpError(404, 'Invoice not found.');
    const result = await verifyPayment(attempt.reference, invoice, context.deploy.context);
    if (result.status !== 'paid') throw new HttpError(503, 'Payment confirmation is pending.');
    return json({ received: true });
  } catch (error) {
    return respondToError(error, 'payment webhook');
  }
}
