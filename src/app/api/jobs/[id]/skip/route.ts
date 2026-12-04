import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import Stripe from 'stripe'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2024-06-20' })

// Skip ONE visit of a recurring series without regenerating it and without
// touching the schedule. Marks the job cancelled + skipped=true; the
// materializer treats skipped visits as covering their slot. No customer email.
export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('business_id').eq('id', user.id).single()

  const { data: job } = await (supabase as any)
    .from('jobs')
    .select('business_id, status, recurring_schedule_id, payment_status, stripe_payment_intent_id, business:businesses(stripe_account_id)')
    .eq('id', params.id)
    .single()

  if (!job || job.business_id !== (profile as any)?.business_id) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (!job.recurring_schedule_id) {
    return NextResponse.json({ error: 'This booking is not part of a recurring schedule.' }, { status: 400 })
  }
  if (['cancelled', 'completed'].includes(job.status)) {
    return NextResponse.json({ error: `Booking is already ${job.status}.` }, { status: 400 })
  }

  let piReleased = false
  if (job.payment_status === 'authorized' && job.stripe_payment_intent_id) {
    const acct = job.business?.stripe_account_id
    try {
      await stripe.paymentIntents.cancel(job.stripe_payment_intent_id, {}, acct ? { stripeAccount: acct } : undefined)
      piReleased = true
    } catch (err: any) {
      console.error(`[skip] Stripe PI cancel failed for job ${params.id}:`, err.message)
    }
  }

  const { error } = await (supabase as any)
    .from('jobs')
    .update({ status: 'cancelled', skipped: true, ...(piReleased ? { payment_status: 'auth_released' } : {}) })
    .eq('id', params.id)

  if (error) {
    return NextResponse.json({ error: `Could not skip visit: ${error.message}. (Has migration 20261204_jobs_skipped_flag.sql been run?)` }, { status: 500 })
  }

  await (supabase as any).from('activity_logs').insert({
    business_id: job.business_id,
    event_type: 'booking_skipped',
    description: 'Recurring visit skipped',
    entity_type: 'job',
    entity_id: params.id,
  })

  return NextResponse.json({ success: true })
}
