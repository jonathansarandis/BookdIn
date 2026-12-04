'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil } from 'lucide-react'

interface Props {
  customer: { id: string; full_name: string; email: string; phone: string | null; notes: string | null }
}

export default function EditCustomerButton({ customer }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    full_name: customer.full_name || '',
    email: customer.email || '',
    phone: customer.phone || '',
    notes: customer.notes || '',
  })

  async function save() {
    setSaving(true)
    setError(null)
    const res = await fetch(`/api/customers/${customer.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setError(data.error || 'Failed to save.'); return }
    setOpen(false)
    router.refresh()
  }

  const input = 'w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-500'

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="p-2 hover:bg-gray-100 rounded-lg transition-colors text-gray-500 flex items-center gap-1.5 text-xs font-medium"
      >
        <Pencil className="w-3.5 h-3.5" /> Edit
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !saving && setOpen(false)}>
          <div className="bg-white rounded-xl p-5 w-full max-w-md space-y-3" onClick={e => e.stopPropagation()}>
            <h3 className="font-semibold text-gray-900">Edit customer</h3>
            <label className="block text-xs text-gray-500">Name
              <input className={input} value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} />
            </label>
            <label className="block text-xs text-gray-500">Email
              <input className={input} type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            </label>
            <label className="block text-xs text-gray-500">Phone
              <input className={input} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
            </label>
            <label className="block text-xs text-gray-500">Notes
              <textarea className={input} rows={3} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            </label>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setOpen(false)} disabled={saving}
                className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg text-gray-700 hover:bg-gray-50">Cancel</button>
              <button onClick={save} disabled={saving}
                className="px-3 py-1.5 text-sm bg-brand-500 text-white rounded-lg hover:bg-brand-600 disabled:opacity-50">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
