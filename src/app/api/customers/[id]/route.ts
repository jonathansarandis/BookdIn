import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// Edit a customer's basic details (name, email, phone, notes). Scoped to the
// caller's business. Does not touch Stripe or bookings.
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('business_id').eq('id', user.id).single()
  const businessId = (profile as any)?.business_id
  if (!businessId) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await request.json().catch(() => ({}))
  const update: Record<string, any> = {}

  if (typeof body.full_name === 'string') {
    const v = body.full_name.trim()
    if (!v) return NextResponse.json({ error: 'Name is required.' }, { status: 400 })
    update.full_name = v
  }
  if (typeof body.email === 'string') {
    const v = body.email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return NextResponse.json({ error: 'Enter a valid email.' }, { status: 400 })
    update.email = v
  }
  if (typeof body.phone === 'string') update.phone = body.phone.trim() || null
  if (typeof body.notes === 'string') update.notes = body.notes.trim() || null

  if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 })

  const { data, error } = await (supabase as any)
    .from('customers')
    .update(update)
    .eq('id', params.id)
    .eq('business_id', businessId)
    .select('id')
    .single()

  if (error || !data) {
    const dup = error?.code === '23505'
    return NextResponse.json(
      { error: dup ? 'Another customer already uses that email.' : (error?.message || 'Not found') },
      { status: dup ? 409 : 404 },
    )
  }
  return NextResponse.json({ success: true })
}
