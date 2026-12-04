// @ts-nocheck
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ArrowLeft, MapPin, User, FileText } from 'lucide-react'
import JobStatusUpdater, { CancelBookingButton } from '@/app/jobs/JobStatusUpdater'
import PayButton from '@/components/payments/PayButton'
import ProviderAssigner from '@/app/jobs/[id]/ProviderAssigner'
import JobMessages from '@/app/jobs/[id]/JobMessages'
import CardSetupButton from '@/app/jobs/[id]/CardSetupButton'
import AdminCardEntry from '@/app/jobs/[id]/AdminCardEntry'
import ChargeButton from '@/app/jobs/[id]/ChargeButton'
import PreauthorizeButton from '@/app/jobs/[id]/PreauthorizeButton'
import UseSavedCardButton from '@/app/jobs/[id]/UseSavedCardButton'
import ChargeNowButton from '@/app/jobs/[id]/ChargeNowButton'
import CancelCardButton from '@/app/jobs/[id]/CancelCardButton'
import NotesEditor from '@/app/jobs/[id]/NotesEditor'
import ScheduleEditor from '@/app/jobs/[id]/ScheduleEditor'
import FollowUpChargeButton from '@/app/jobs/[id]/FollowUpChargeButton'
import EditChargeAmount from '@/app/jobs/[id]/EditChargeAmount'
import AddCustomAddon from '@/app/jobs/[id]/AddCustomAddon'
import PriceOverrideEditor from '@/app/jobs/[id]/PriceOverrideEditor'
import ResendConfirmationButton from '@/app/jobs/[id]/ResendConfirmationButton'
import ProviderFeeEditor from '@/app/jobs/[id]/ProviderFeeEditor'
import RefundButton from '@/app/jobs/[id]/RefundButton'
import DeleteBookingButton from '@/app/jobs/[id]/DeleteBookingButton'
import CancelSeriesButton from '@/app/jobs/[id]/CancelSeriesButton'
import SkipVisitButton from '@/app/jobs/[id]/SkipVisitButton'
import RemoveChargeButton from '@/app/jobs/[id]/RemoveChargeButton'
import MarkPaidButton from '@/app/jobs/[id]/MarkPaidButton'
import { getChargeableAmount, getProviderPayout } from '@/lib/pricing'

const STATUS_STYLES = {
  pending:     'bg-yellow-100 text-yellow-800',
  confirmed:   'bg-blue-100 text-blue-800',
  in_progress: 'bg-purple-100 text-purple-800',
  completed:   'bg-green-100 text-green-800',
  cancelled:   'bg-red-100 text-red-800',
}

const STATUS_LABELS = {
  pending:     'Pending',
  confirmed:   'Confirmed',
  in_progress: 'In progress',
  completed:   'Completed',
  cancelled:   'Cancelled',
}

async function listPhotos(adminClient: any, businessId: string, jobId: string, folder: string) {
  try {
    const prefix = `${businessId}/${jobId}/${folder}`
    const { data: files } = await adminClient.storage.from('job-photos').list(prefix)
    if (!files?.length) return []
    const urls = await Promise.all(
      files
        .filter((f: any) => f.name && f.name !== '.emptyFolderPlaceholder')
        .map(async (f: any) => {
          const { data } = await adminClient.storage
            .from('job-photos')
            .createSignedUrl(`${prefix}/${f.name}`, 7 * 24 * 3600)
          return data?.signedUrl ?? null
        })
    )
    return urls.filter(Boolean)
  } catch {
    return []
  }
}

export default async function JobDetailPage({ params }: { params: { id: string } }) {
  const supabase    = createClient()
  const adminClient = createAdminClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('business_id, full_name')
    .eq('id', user.id)
    .single()

  const [{ data: job }, { data: providers }, { data: business }] = await Promise.all([
    supabase
      .from('jobs')
      .select(`
        *,
        customer:customers(id, full_name, email, phone),
        service:services(id, name, base_price),
        provider:providers(id, display_name, color, payout_percent),
        address:addresses(line1, city, state, postcode),
        location:locations(timezone),
        job_extras(id, name, price, quantity, extra:extras(is_quote_only))
      `)
      .eq('id', params.id)
      .eq('business_id', profile?.business_id)
      .single(),
    supabase
      .from('providers')
      .select('id, display_name, color')
      .eq('business_id', profile?.business_id)
      .eq('is_active', true)
      .order('display_name'),
    supabase
      .from('businesses')
      .select('tax_rate, tax_mode, tax_name, show_tax, timezone')
      .eq('id', profile?.business_id)
      .single(),
  ])

  if (!job) redirect('/jobs')
  if (job.parent_job_id) redirect(`/jobs/${job.parent_job_id}#charge-${job.id}`)

  let childJobs: any[] = []
  if (!job.parent_job_id) {
    const { data: kids } = await adminClient
      .from('jobs')
      .select('id, total_price, payment_status, created_at, customer_notes')
      .eq('parent_job_id', job.id)
      .order('created_at', { ascending: true })
    childJobs = kids ?? []
  }

  const businessId = profile?.business_id ?? ''

  // Card brand/last4 for display next to the payment status — sourced from
  // customer_payment_methods (kept in sync whenever a card is saved/reused)
  // rather than calling Stripe on every page load.
  let savedCard: { card_brand: string | null; card_last4: string | null } | null = null
  // The customer's saved card (one per customer+business) — offered as a one-click
  // "use saved card" on bookings that don't have it attached yet.
  let customerCard: { stripe_payment_method_id: string; card_brand: string | null; card_last4: string | null } | null = null
  if (job.customer_id) {
    const { data: cpm } = await adminClient
      .from('customer_payment_methods')
      .select('stripe_payment_method_id, card_brand, card_last4')
      .eq('customer_id', job.customer_id)
      .eq('business_id', businessId)
      .maybeSingle()
    customerCard = cpm ?? null
    if (job.stripe_payment_method_id) savedCard = cpm ?? null
  }
  const canUseSavedCard = !!job.customer_id && job.status !== 'cancelled'

  // Photos
  const [beforePhotos, afterPhotos] = await Promise.all([
    listPhotos(adminClient, businessId, job.id, 'before'),
    listPhotos(adminClient, businessId, job.id, 'after'),
  ])

  // Messages
  const { data: messages } = await supabase
    .from('messages')
    .select('id, created_at, sender_name, sender_role, content')
    .eq('job_id', job.id)
    .order('created_at', { ascending: true })

  // Provider location
  let providerLocation = null
  if (job.provider_id) {
    const { data: loc } = await supabase
      .from('provider_locations')
      .select('status, updated_at')
      .eq('provider_id', job.provider_id)
      .single()
    if (loc) {
      const ageMs = Date.now() - new Date(loc.updated_at).getTime()
      if (ageMs < 5 * 60 * 1000 && loc.status !== 'offline') {
        providerLocation = { ...loc, ageMin: Math.floor(ageMs / 60000) }
      }
    }
  }

  const isPaid  = job.payment_status === 'paid'
  const canPay  = job.payment_status === 'unpaid' && job.status !== 'cancelled' && job.total_price > 0

  const PAYMENT_STATUS_STYLES: Record<string, string> = {
    unpaid:          'bg-yellow-100 text-yellow-700',
    card_on_file:    'bg-blue-100 text-blue-700',
    authorized:      'bg-indigo-100 text-indigo-700',
    paid:            'bg-green-100 text-green-700',
    auth_failed:     'bg-red-100 text-red-700',
    capture_failed:  'bg-red-100 text-red-700',
    auth_released:   'bg-gray-100 text-gray-600',
  }
  const PAYMENT_STATUS_LABELS: Record<string, string> = {
    unpaid:          'Unpaid',
    card_on_file:    'Card saved',
    authorized:      'Pre-authorized',
    paid:            'Paid',
    auth_failed:     'Auth failed',
    capture_failed:  'Capture failed',
    auth_released:   'Authorization released',
  }
  const paymentStatus = job.payment_status ?? 'unpaid'
  const paymentPillStyle = PAYMENT_STATUS_STYLES[paymentStatus] ?? 'bg-gray-100 text-gray-700'
  const paymentPillLabel = PAYMENT_STATUS_LABELS[paymentStatus] ?? paymentStatus

  const taxName = business?.tax_name?.trim() || 'Tax'
  const derivedTotalCents = job.total_price ?? job.price ?? 0
  const chargeableCents = getChargeableAmount(job)
  const taxCents = job.tax_amount ?? 0
  const subtotalCents = derivedTotalCents - taxCents
  const showTaxBreakdown = (business?.show_tax ?? false) && taxCents > 0

  const taxRate = Number(business?.tax_rate ?? 0)
  const taxMode = (business?.tax_mode ?? 'exclusive') as 'exclusive' | 'inclusive'
  const payoutCents = job.provider_id
    ? getProviderPayout(job, job.provider ?? {}, taxRate, taxMode)
    : 0

  return (
    <div className="max-w-4xl mx-auto space-y-6">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/calendar" className="p-2 rounded-lg hover:bg-gray-100 transition-colors">
            <ArrowLeft className="w-5 h-5 text-gray-500" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">Booking #{job.id.slice(0, 8).toUpperCase()}</h1>
            <p className="text-sm text-gray-500">{job.service?.name || 'Service'}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <DeleteBookingButton jobId={job.id} customerName={job.customer?.full_name} paymentStatus={job.payment_status} />
          {job.recurring_schedule_id && (
            <SkipVisitButton jobId={job.id} status={job.status} />
          )}
          {['weekly', 'fortnightly', 'monthly'].includes(job.frequency) && (
            <CancelSeriesButton jobId={job.id} customerName={job.customer?.full_name} />
          )}
          <CancelBookingButton jobId={job.id} status={job.status} />
          <Link
            href={`/booking?rebook=${job.id}`}
            className="px-3 py-1.5 text-sm font-medium border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors text-gray-700"
          >
            Rebook
          </Link>
          {isPaid || job.status === 'cancelled' ? (
            <span
              title="Cannot edit a paid or cancelled booking. Refund or rebook instead."
              className="px-3 py-1.5 text-sm font-medium border border-gray-200 rounded-lg text-gray-400 cursor-not-allowed select-none"
            >
              Edit booking
            </span>
          ) : (
            <Link
              href={`/booking?edit=${job.id}`}
              className="px-3 py-1.5 text-sm font-medium border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors text-gray-700"
            >
              Edit booking
            </Link>
          )}
          <span className={`px-3 py-1 rounded-full text-sm font-medium ${STATUS_STYLES[job.status] || 'bg-gray-100 text-gray-700'}`}>
            {STATUS_LABELS[job.status] || job.status}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">

        {/* Main details */}
        <div className="md:col-span-2 space-y-5">

          {/* Schedule */}
          <ScheduleEditor
            jobId={job.id}
            initialScheduledAt={job.scheduled_at}
            // The job's own location timezone must win here, matching Calendar,
            // the Provider portal, admin "New booking", the public booking form,
            // and the voice agent — all of which already convert scheduled_at
            // using the job's actual location timezone, not the business default.
            // This page previously always used business.timezone regardless of
            // location, which was self-consistent (round-tripped fine) but wrong
            // for any non-default-timezone location: it displayed a shifted time
            // compared to every other view, and silently re-shifted scheduled_at
            // by that offset if the time was ever edited here.
            businessTimezone={job.location?.timezone || business?.timezone || 'Australia/Melbourne'}
            initialIsFlexibleTime={job.is_flexible_time ?? false}
          />

          {/* Service details — room counts shown only for room-based services */}
          {(job.bedrooms != null || job.bathrooms != null) && (
            <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-2">
              <h2 className="font-semibold text-gray-900">Service details</h2>
              <div className="flex items-center gap-4 text-sm text-gray-600">
                {job.bedrooms != null && (
                  <span>{job.bedrooms} bedroom{job.bedrooms !== 1 ? 's' : ''}</span>
                )}
                {job.bathrooms != null && (
                  <span>{job.bathrooms} bathroom{job.bathrooms !== 1 ? 's' : ''}</span>
                )}
              </div>
            </div>
          )}

          {/* Address */}
          {job.address && (
            <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-2">
              <h2 className="font-semibold text-gray-900">Address</h2>
              <div className="flex items-start gap-2 text-sm text-gray-600">
                <MapPin className="w-4 h-4 text-gray-400 mt-0.5" />
                <span>{job.address.line1}, {job.address.city} {job.address.state} {job.address.postcode}</span>
              </div>
            </div>
          )}

          {/* Customer */}
          {job.customer && (
            <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-2">
              <h2 className="font-semibold text-gray-900">Customer</h2>
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <User className="w-4 h-4 text-gray-400" />
                <Link href={`/customers/${job.customer.id}`} className="text-brand-600 hover:underline font-medium">
                  {job.customer.full_name}
                </Link>
              </div>
              {job.customer.email && <p className="text-sm text-gray-500 ml-6">{job.customer.email}</p>}
              {job.customer.phone && <p className="text-sm text-gray-500 ml-6">{job.customer.phone}</p>}
            </div>
          )}

          {/* Provider */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gray-900">Service provider</h2>
              {providerLocation && (
                <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                  providerLocation.status === 'on_site'
                    ? 'bg-green-100 text-green-700'
                    : 'bg-blue-100 text-blue-700'
                }`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-current inline-block" />
                  {providerLocation.status === 'on_site' ? 'Provider on site' : 'Provider en route'}
                  {' · '}
                  {providerLocation.ageMin === 0 ? 'just now' : `${providerLocation.ageMin}m ago`}
                </span>
              )}
            </div>
            <ProviderAssigner
              jobId={job.id}
              recurringScheduleId={job.recurring_schedule_id || null}
              currentProviderId={job.provider_id || null}
              currentProviderName={job.provider?.display_name || null}
              currentProviderColor={job.provider?.color || null}
              providers={providers || []}
            />
          </div>

          {/* Notes */}
          <NotesEditor jobId={job.id} initialNotes={job.notes ?? null} />

          {/* Add-ons — structured extras saved via job_extras join table */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <h2 className="font-semibold text-gray-900">Add-ons</h2>
            {job.job_extras?.length > 0
              ? job.job_extras.map((extra: any) => (
                  <div key={extra.id} className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">
                      {extra.name}
                      {(extra.quantity ?? 1) > 1 && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 text-xs font-medium">×{extra.quantity}</span>}
                    </span>
                    {extra.extra?.is_quote_only
                      ? <span className="text-gray-500 italic text-xs">Quote on arrival</span>
                      : <span className="text-gray-900 font-medium">
                          +${((extra.price * (extra.quantity ?? 1)) / 100).toFixed(2)}
                          {(extra.quantity ?? 1) > 1 && <span className="block text-xs text-gray-400 font-normal text-right">${(extra.price / 100).toFixed(2)} each</span>}
                        </span>
                    }
                  </div>
                ))
              : <p className="text-sm text-gray-400">No add-ons</p>
            }
            <div className="border-t border-gray-100 pt-3">
              <AddCustomAddon jobId={job.id} />
            </div>
          </div>

          {/* Legacy customer notes — only shows for historical records */}
          {job.customer_notes && (
            <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-2">
              <h2 className="font-semibold text-gray-900 text-sm">Booking notes <span className="text-gray-400 font-normal">(legacy)</span></h2>
              <div className="flex items-start gap-2 text-sm text-gray-600">
                <FileText className="w-4 h-4 text-gray-400 mt-0.5" />
                <p>{job.customer_notes}</p>
              </div>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-5">

          {/* Payment */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
            <h2 className="font-semibold text-gray-900">Payment</h2>
            {showTaxBreakdown && (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">Subtotal</span>
                  <span className="text-gray-900">${(subtotalCents / 100).toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">{taxName}</span>
                  <span className="text-gray-900">${(taxCents / 100).toFixed(2)}</span>
                </div>
              </>
            )}
            <PriceOverrideEditor
              jobId={job.id}
              initialOverride={job.price_override ?? null}
              derivedTotal={derivedTotalCents}
              showBorder={showTaxBreakdown}
            />
            {job.customer?.email && (
              <ResendConfirmationButton jobId={job.id} />
            )}
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-500">Status</span>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${paymentPillStyle}`}>
                {paymentPillLabel}
              </span>
            </div>

            {job.stripe_payment_method_id && savedCard?.card_last4 && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Card on file</span>
                <span className="text-gray-900 capitalize">
                  {savedCard.card_brand || 'Card'} •••• {savedCard.card_last4}
                </span>
              </div>
            )}

            {job.provider_id && (
              <>
                <div className="border-t border-gray-100" />
                <ProviderFeeEditor
                  jobId={job.id}
                  providerName={job.provider?.display_name || null}
                  initialFeeExtra={job.provider_fee_extra ?? null}
                  payoutCents={payoutCents}
                />
              </>
            )}

            {/* unpaid — manual payment or send card link */}
            {paymentStatus === 'unpaid' && job.status !== 'cancelled' && (
              <>
                {canPay && (
                  <PayButton jobId={job.id} amount={chargeableCents}
                    label={`Collect payment · $${(chargeableCents / 100).toFixed(2)}`} />
                )}
                {canUseSavedCard && (
                  <UseSavedCardButton jobId={job.id} customerId={job.customer_id} currentPaymentMethodId={job.stripe_payment_method_id ?? null} fallback={customerCard ? { paymentMethodId: customerCard.stripe_payment_method_id, brand: customerCard.card_brand, last4: customerCard.card_last4 } : null} />
                )}
                <AdminCardEntry jobId={job.id} hasCard={false} />
                <CardSetupButton jobId={job.id} hasCard={false} />
              </>
            )}

            {/* card_on_file — full admin action set */}
            {paymentStatus === 'card_on_file' && (
              <div className="space-y-2">
                <p className="text-xs text-blue-700 bg-blue-50 rounded-lg px-3 py-2 leading-relaxed">
                  Card saved. A pre-authorisation will run automatically the day before the service.
                </p>
                <PreauthorizeButton jobId={job.id} />
                <ChargeNowButton jobId={job.id} totalPrice={chargeableCents} />
                {canUseSavedCard && (
                  <UseSavedCardButton jobId={job.id} customerId={job.customer_id} currentPaymentMethodId={job.stripe_payment_method_id ?? null} fallback={customerCard ? { paymentMethodId: customerCard.stripe_payment_method_id, brand: customerCard.card_brand, last4: customerCard.card_last4 } : null} />
                )}
                <AdminCardEntry jobId={job.id} hasCard={true} />
                <CardSetupButton jobId={job.id} hasCard={true} />
                <CancelCardButton jobId={job.id} label="Cancel saved card" />
              </div>
            )}

            {/* authorized — capture or cancel pre-auth */}
            {paymentStatus === 'authorized' && (
              <div className="space-y-2">
                <ChargeButton jobId={job.id} totalPrice={chargeableCents} />
                <CancelCardButton jobId={job.id} label="Cancel pre-authorization" mode="release" />
              </div>
            )}

            {/* paid */}
            {paymentStatus === 'paid' && (
              <div className="space-y-2">
                <p className="text-xs text-green-600 text-center">
                  ✓ Payment received
                  {job.final_charged_amount && job.final_charged_amount !== job.total_price
                    ? ` · $${(job.final_charged_amount / 100).toFixed(2)} charged`
                    : ''}
                </p>
                <RefundButton jobId={job.id} chargedCents={job.final_charged_amount ?? derivedTotalCents} />
              </div>
            )}

            {/* auth_failed — retry pre-auth or collect new card */}
            {paymentStatus === 'auth_failed' && job.status !== 'cancelled' && (
              <div className="space-y-2">
                <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 leading-relaxed">
                  Pre-authorisation failed. Retry with the saved card or collect a new one.
                </p>
                <PreauthorizeButton jobId={job.id} label="Try pre-authorize again" />
                {canUseSavedCard && (
                  <UseSavedCardButton jobId={job.id} customerId={job.customer_id} currentPaymentMethodId={job.stripe_payment_method_id ?? null} fallback={customerCard ? { paymentMethodId: customerCard.stripe_payment_method_id, brand: customerCard.card_brand, last4: customerCard.card_last4 } : null} />
                )}
                <AdminCardEntry jobId={job.id} hasCard={false} />
                <CardSetupButton jobId={job.id} hasCard={false} />
              </div>
            )}

            {/* capture_failed — retry capture */}
            {paymentStatus === 'capture_failed' && (
              <div className="space-y-2">
                <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 leading-relaxed">
                  Capture failed. You can retry below.
                </p>
                <ChargeButton jobId={job.id} totalPrice={chargeableCents} />
              </div>
            )}

            {/* Fallback for payments collected outside Stripe entirely — cash,
                bank transfer, invoice paid elsewhere, etc. */}
            {paymentStatus !== 'paid' && job.status !== 'cancelled' && (
              <>
                <div className="border-t border-gray-100" />
                <MarkPaidButton jobId={job.id} />
              </>
            )}

            {['authorized', 'paid'].includes(job.payment_status) && job.stripe_payment_method_id && (
              <>
                <div className="border-t border-gray-100" />
                <FollowUpChargeButton jobId={job.id} />
              </>
            )}
          </div>

          {childJobs.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-5">
              <h2 className="font-semibold text-gray-900 mb-3">Additional charges</h2>
              <div className="divide-y divide-gray-100">
                {childJobs.map((child: any) => (
                  <div
                    key={child.id}
                    id={`charge-${child.id}`}
                    className="py-3 space-y-2 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-gray-900 whitespace-nowrap">
                        ${(child.total_price / 100).toFixed(2)} AUD
                      </span>
                      <span className={`ml-auto shrink-0 px-2 py-0.5 rounded-full text-xs font-medium ${PAYMENT_STATUS_STYLES[child.payment_status] ?? 'bg-gray-100 text-gray-700'}`}>
                        {PAYMENT_STATUS_LABELS[child.payment_status] ?? child.payment_status}
                      </span>
                      <span className="shrink-0 text-gray-500 text-xs whitespace-nowrap">
                        {new Date(child.created_at).toLocaleDateString('en-AU')}
                      </span>
                    </div>
                    {child.customer_notes && (
                      <p className="text-xs text-gray-500">{child.customer_notes}</p>
                    )}
                    {child.payment_status === 'authorized' && (
                      <div className="space-y-1.5 pt-2 border-t border-gray-100">
                        <div className="opacity-80">
                          <ChargeNowButton jobId={child.id} totalPrice={child.total_price} label="Capture payment" />
                        </div>
                        <CancelCardButton jobId={child.id} label="Cancel pre-authorization" mode="release" />
                      </div>
                    )}
                    {child.payment_status === 'paid' && (
                      <p className="text-xs text-green-600">✓ Payment received</p>
                    )}
                    {child.payment_status === 'auth_failed' && (
                      <div className="space-y-1.5 pt-2 border-t border-gray-100">
                        <p className="text-xs text-red-600">Authorization failed</p>
                        <PreauthorizeButton jobId={child.id} label="Try again" />
                        <EditChargeAmount jobId={child.id} totalPrice={child.total_price} />
                        <MarkPaidButton jobId={child.id} />
                        <RemoveChargeButton jobId={child.id} />
                      </div>
                    )}
                    {child.payment_status === 'capture_failed' && (
                      <p className="text-xs text-red-600">Capture failed</p>
                    )}
                    {/* Cancelling a pre-auth ('release') returns the charge to card_on_file —
                        previously there was no way to delete it from there, so a declined
                        upsell kept counting in the booking total and revenue. */}
                    {['card_on_file', 'unpaid', 'pending'].includes(child.payment_status) && (
                      <div className="space-y-1.5 pt-2 border-t border-gray-100">
                        <p className="text-xs text-gray-500">Not charged. Remove it if the customer isn&apos;t going ahead.</p>
                        <EditChargeAmount jobId={child.id} totalPrice={child.total_price} />
                        <MarkPaidButton jobId={child.id} />
                        <RemoveChargeButton jobId={child.id} />
                      </div>
                    )}
                    {child.payment_status === 'auth_released' && (
                      <div className="space-y-1.5 pt-2 border-t border-gray-100">
                        <p className="text-xs text-gray-500">Authorization released</p>
                        <EditChargeAmount jobId={child.id} totalPrice={child.total_price} />
                        <MarkPaidButton jobId={child.id} />
                        <RemoveChargeButton jobId={child.id} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Status updater */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <h2 className="font-semibold text-gray-900">Update status</h2>
            <JobStatusUpdater jobId={job.id} currentStatus={job.status} providers={[]} currentProviderId={job.provider_id || null} customerId={job.customer_id || null} businessId={profile?.business_id || null} scheduledAt={job.scheduled_at} timezone={job.location?.timezone || business?.timezone || 'Australia/Melbourne'} />
          </div>

          {/* Photos — Before */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <h2 className="font-semibold text-gray-900">Photos</h2>

            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Before</p>
              {beforePhotos.length === 0 ? (
                <p className="text-xs text-gray-400">No photos yet</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {beforePhotos.map((url, i) => (
                    <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                      className="aspect-square rounded-lg overflow-hidden bg-gray-100 block">
                      <img src={url} alt="Before" className="w-full h-full object-cover hover:opacity-90 transition-opacity" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">After</p>
              {afterPhotos.length === 0 ? (
                <p className="text-xs text-gray-400">No photos yet</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {afterPhotos.map((url, i) => (
                    <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                      className="aspect-square rounded-lg overflow-hidden bg-gray-100 block">
                      <img src={url} alt="After" className="w-full h-full object-cover hover:opacity-90 transition-opacity" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Messages */}
          <JobMessages
            jobId={job.id}
            businessId={businessId}
            senderName={profile?.full_name ?? 'Owner'}
            initialMessages={messages ?? []}
          />

        </div>
      </div>
    </div>
  )
}
