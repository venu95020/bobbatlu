import { useEffect, useState } from 'react'
import api from '../api'

export default function Items() {
  const [items, setItems] = useState([])
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [editPrice, setEditPrice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function loadItems() {
    const { data } = await api.get('/store/products')
    setItems(data)
  }

  useEffect(() => {
    loadItems().catch(() => setError('Could not load items. Check the server connection.'))
  }, [])

  async function addItem(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const { data } = await api.post('/store/products', { name, price: Number(price) })
      setItems((current) => [...current, data].sort((first, second) => first.name.localeCompare(second.name)))
      setName('')
      setPrice('')
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save this item.')
    } finally {
      setBusy(false)
    }
  }

  function startEditing(item) {
    setError('')
    setEditingId(item.id)
    setEditName(item.name)
    setEditPrice(String(item.price))
  }

  function cancelEditing() {
    setEditingId(null)
    setEditName('')
    setEditPrice('')
  }

  async function saveItem(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const { data } = await api.put(`/store/products/${editingId}`, {
        name: editName,
        price: Number(editPrice),
      })
      setItems((current) => current
        .map((item) => item.id === editingId ? data : item)
        .sort((first, second) => first.name.localeCompare(second.name)))
      cancelEditing()
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not update this item.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteItem(item) {
    if (!window.confirm(`Delete "${item.name}" from the menu?`)) return
    setError('')
    setBusy(true)
    try {
      await api.delete(`/store/products/${item.id}`)
      setItems((current) => current.filter((currentItem) => currentItem.id !== item.id))
      if (editingId === item.id) cancelEditing()
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not delete this item.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mx-auto max-w-4xl">
      <header className="mb-6 border-b border-slate-200 pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-terracotta-700">Catalog</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900">Items</h1>
      </header>

      <form onSubmit={addItem} className="mb-8 grid gap-4 border-b border-slate-200 pb-6 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
        <label className="block text-sm font-medium text-slate-700">Item name
          <input required maxLength={255} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" placeholder="e.g. Filter coffee" />
        </label>
        <label className="block text-sm font-medium text-slate-700">Price
          <input required min="0.01" step="0.01" type="number" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" placeholder="0.00" />
        </label>
        <button disabled={busy} className="rounded-md bg-terracotta-700 px-5 py-2.5 font-semibold text-white hover:bg-terracotta-800 disabled:opacity-60">{busy ? 'Adding…' : 'Add item'}</button>
      </form>

      {error && <p role="alert" className="mb-4 text-sm text-rose-700">{error}</p>}
      <div className="flex items-center justify-between border-b border-slate-200 pb-3">
        <h2 className="text-lg font-semibold text-slate-900">Available items</h2>
        <span className="text-sm text-slate-500">{items.length} items</span>
      </div>
      {items.length ? (
        <ul className="divide-y divide-slate-200">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-4 py-4">
              {editingId === item.id ? (
                <form onSubmit={saveItem} className="flex w-full flex-wrap items-end gap-3">
                  <label className="block min-w-48 flex-1 text-sm font-medium text-slate-700">Item name
                    <input required maxLength={255} value={editName} onChange={(event) => setEditName(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
                  </label>
                  <label className="block w-28 text-sm font-medium text-slate-700">Price
                    <input required min="0.01" step="0.01" type="number" value={editPrice} onChange={(event) => setEditPrice(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
                  </label>
                  <button disabled={busy} className="rounded-md bg-terracotta-700 px-4 py-2 font-semibold text-white disabled:opacity-60">{busy ? 'Saving…' : 'Save'}</button>
                  <button type="button" onClick={cancelEditing} className="rounded-md border border-slate-300 px-4 py-2 font-semibold text-slate-700">Cancel</button>
                </form>
              ) : (
                <>
                  <span className="font-medium text-slate-800">{item.name}</span>
                  <div className="flex items-center gap-3">
                    <span className="tabular-nums font-semibold text-slate-900">₹{Number(item.price).toFixed(2)}</span>
                    <button type="button" onClick={() => startEditing(item)} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Edit</button>
                    <button type="button" disabled={busy} onClick={() => deleteItem(item)} className="rounded-md border border-rose-300 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60">Delete</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="py-10 text-center text-sm text-slate-500">No items yet. Add the first item above.</p>}
    </section>
  )
}