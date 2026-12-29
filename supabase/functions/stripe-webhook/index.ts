// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY, and optionally TRIP_MAIL_FROM, REPLY_TO, SITE_URL.
import { handler } from './handler.ts';

Deno.serve(handler);
