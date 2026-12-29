// Secrets: STRIPE_SECRET_KEY, RESEND_API_KEY, and optionally TRIP_MAIL_FROM, REPLY_TO, SITE_URL, DEV_ORIGIN.
import { handler } from './handler.ts';

Deno.serve(handler);
