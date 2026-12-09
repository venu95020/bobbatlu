import { useEffect, useState } from 'react'
import api from '../api'

const money = (amount) => `₹${Number(amount).toFixed(2)}`

function localDate(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function initialDateRange(offset = 0) {
  const date = new Date()
  date.setDate(date.getDate() - offset)
  const value = localDate(date)
  return { from: value, to: value }
}

export default function Reports() {
  const [dates, setDates] = useState(() => initialDateRange())
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionBillId, setActionBillId] = useState(null)
  const [editingBill, setEditingBill] = useState(null)
  const [editItems, setEditItems] = useState([])
  const [editProducts, setEditProducts] = useState([])
  const [editError, setEditError] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [productsLoading, setProductsLoading] = useState(false)
  const [printBill, setPrintBill] = useState(null)

  async function loadReport(from = dates.from, to = dates.to) {
    setError('')
    setBusy(true)
    try {
      const { data } = await api.get('/store/reports', { params: { from, to } })
      setReport(data)
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load the sales report.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    loadReport(dates.from, dates.to)
  }, [])

  useEffect(() => {
    if (!printBill) return undefined
    const timer = window.setTimeout(() => window.print(), 100)
    const handleAfterPrint = () => setPrintBill(null)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [printBill])

  function choosePreset(offset) {
    const range = initialDateRange(offset)
    setDates(range)
    loadReport(range.from, range.to)
  }

  function submitDates(event) {
    event.preventDefault()
    const daySpan = (Date.parse(`${dates.to}T00:00:00`) - Date.parse(`${dates.from}T00:00:00`)) / 86_400_000
    if (!dates.from || !dates.to || daySpan < 0 || daySpan > 30) {
      setError('Choose a valid date range of no more than 31 days.')
      return
    }
    loadReport()
  }

  async function startEditing(bill) {
    setEditingBill(bill)
    setEditItems(bill.items.map((item) => ({ ...item, quantity: Number(item.quantity) })))
    setEditError('')
    setProductsLoading(true)
    try {
      const { data } = await api.get('/store/products')
      setEditProducts(data)
    } catch (requestError) {
      setEditError(requestError.response?.data?.message || 'Could not load items to add.')
    } finally {
      setProductsLoading(false)
    }
  }

  function addInvoiceItem(product) {
    setEditItems((current) => {
      const existing = current.find((item) => (
        item.productId !== null
        && item.productId !== undefined
        && String(item.productId) === String(product.id)
        && Number(item.price) === Number(product.price)
      ))
      if (existing) {
        return current.map((item) => (item === existing && Number(item.quantity) < 999
          ? { ...item, quantity: Number(item.quantity) + 1 }
          : item))
      }
      return [...current, {
        clientKey: crypto.randomUUID(),
        productId: String(product.id),
        name: product.name,
        price: Number(product.price),
        quantity: 1,
      }]
    })
  }

  function changeInvoiceQuantity(itemKey, difference) {
    setEditItems((current) => current
      .map((item) => (item.orderItemId ?? item.clientKey) === itemKey
        ? { ...item, quantity: Number(item.quantity) + difference }
        : item)
      .filter((item) => Number(item.quantity) > 0))
  }

  async function saveInvoice(event) {
    event.preventDefault()
    if (!editItems.some((item) => Number(item.quantity) > 0)) {
      setEditError('An invoice must contain at least one item.')
      return
    }
    setEditBusy(true)
    setEditError('')
    try {
      await api.put(`/store/orders/${editingBill.id}`, {
        items: editItems.map((item) => ({
          ...(item.orderItemId ? { orderItemId: item.orderItemId } : { productId: item.productId }),
          quantity: Number(item.quantity),
        })),
      })
      setEditingBill(null)
      await loadReport()
    } catch (requestError) {
      setEditError(requestError.response?.data?.message || 'Could not update this invoice.')
    } finally {
      setEditBusy(false)
    }
  }

  async function cancelInvoice(bill) {
    if (!window.confirm(`Cancel invoice ${bill.bill_no}? It will remain visible but be excluded from sales totals.`)) return
    setActionBillId(bill.id)
    setError('')
    try {
      await api.post(`/store/orders/${bill.id}/cancel`)
      await loadReport()
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not cancel this invoice.')
    } finally {
      setActionBillId(null)
    }
  }

  const editedTotal = editItems.reduce((sum, item) => (
    sum + Math.round(Number(item.price) * 100) * Number(item.quantity || 0)
  ), 0) / 100

  const dailyRows = new Map()
  for (const row of report?.daily || []) {
    dailyRows.set(row.sale_date, {
      cash: { count: row.cashSaleCount, total: row.cashTotal },
      upi: { count: row.upiSaleCount, total: row.upiTotal },
      total: row.total,
    })
  }

  return (
    <section className="reports-page mx-auto max-w-5xl">
      <header className="mb-6 border-b border-slate-200 pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-terracotta-700">Sales overview</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900">Reports</h1>
      </header>

      <div className="mb-6 flex flex-wrap gap-2">
        <button onClick={() => choosePreset(0)} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:border-terracotta-700">Today</button>
        <button onClick={() => choosePreset(1)} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:border-terracotta-700">Yesterday</button>
      </div>

      <form onSubmit={submitDates} className="mb-8 grid gap-3 border-b border-slate-200 pb-6 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-sm font-medium text-slate-700">From
          <input type="date" required value={dates.from} max={dates.to || undefined} onChange={(event) => setDates((current) => ({ ...current, from: event.target.value }))} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" />
        </label>
        <label className="text-sm font-medium text-slate-700">To
          <input type="date" required value={dates.to} min={dates.from || undefined} max={localDate(new Date())} onChange={(event) => setDates((current) => ({ ...current, to: event.target.value }))} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" />
        </label>
        <button disabled={busy} className="rounded-md bg-terracotta-700 px-5 py-2.5 font-semibold text-white disabled:opacity-60">{busy ? 'Loading…' : 'Apply dates'}</button>
      </form>

      {error && <p role="alert" className="mb-5 text-sm text-rose-700">{error}</p>}
      {report && <>
        <p className="mb-4 text-sm text-slate-500">{report.from} to {report.to}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <article className="border-l-4 border-slate-800 bg-white p-4">
            <p className="text-sm font-medium text-slate-500">Total sales · {report.saleCount} bills</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{money(report.totalSales)}</p>
          </article>
          <article className="border-l-4 border-emerald-600 bg-white p-4">
            <p className="text-sm font-medium text-slate-500">Cash · {report.summary.cash.saleCount} bills</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{money(report.summary.cash.total)}</p>
          </article>
          <article className="border-l-4 border-terracotta-600 bg-white p-4">
            <p className="text-sm font-medium text-slate-500">UPI · {report.summary.upi.saleCount} bills</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{money(report.summary.upi.total)}</p>
          </article>
        </div>

        <div className="mt-8 overflow-x-auto">
          <h2 className="mb-3 text-lg font-semibold text-slate-900">Daily breakdown</h2>
          <table className="w-full border-collapse text-left text-sm">
            <thead><tr className="border-y border-slate-300 text-slate-500"><th className="py-3 pr-4 font-medium">Date</th><th className="py-3 pr-4 font-medium">Cash</th><th className="py-3 pr-4 font-medium">UPI</th><th className="py-3 font-medium">Total</th></tr></thead>
            <tbody>
              {[...dailyRows.entries()].sort(([first], [second]) => second.localeCompare(first)).map(([day, values]) => (
                <tr key={day} className="border-b border-slate-200">
                  <td className="py-3 pr-4 font-medium text-slate-800">{day}</td>
                  <td className="py-3 pr-4 tabular-nums">{money(values.cash.total)} <span className="text-slate-500">({values.cash.count})</span></td>
                  <td className="py-3 pr-4 tabular-nums">{money(values.upi.total)} <span className="text-slate-500">({values.upi.count})</span></td>
                  <td className="py-3 font-semibold tabular-nums">{money(values.total)}</td>
                </tr>
              ))}
              {!dailyRows.size && <tr><td colSpan="4" className="py-8 text-center text-slate-500">No paid sales in this date range.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="mt-10 overflow-x-auto">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">Bills</h2>
            <span className="text-sm text-slate-500">{report.bills.length} invoices</span>
          </div>
          <table className="w-full min-w-[58rem] border-collapse text-left text-sm">
            <thead><tr className="border-y border-slate-300 text-slate-500"><th className="py-3 pr-4 font-medium">Bill</th><th className="py-3 pr-4 font-medium">Time</th><th className="py-3 pr-4 font-medium">Items</th><th className="py-3 pr-4 font-medium">Payment</th><th className="py-3 pr-4 font-medium">Status</th><th className="py-3 pr-4 text-right font-medium">Total</th><th className="py-3 text-right font-medium">Actions</th></tr></thead>
            <tbody>
              {report.bills.map((bill) => (
                <tr key={bill.id} className="border-b border-slate-200 align-top">
                  <td className="py-3 pr-4 font-medium text-slate-800">{bill.bill_no}</td>
                  <td className="whitespace-nowrap py-3 pr-4 text-slate-600">{new Date(bill.created_at).toLocaleString()}</td>
                  <td className="py-3 pr-4">{bill.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</td>
                  <td className="py-3 pr-4 font-medium text-slate-700">
                    {bill.payment_method === 'split'
                      ? <>CASH {money(bill.cash_amount)} + UPI {money(bill.upi_amount)}</>
                      : bill.payment_method.toUpperCase()}
                  </td>
                  <td className="py-3 pr-4"><span className={bill.payment_status === 'cancelled' ? 'font-semibold text-rose-700' : 'font-medium text-emerald-700'}>{bill.payment_status === 'cancelled' ? 'Cancelled' : 'Paid'}</span></td>
                  <td className="whitespace-nowrap py-3 pr-4 text-right font-semibold tabular-nums">{money(bill.total)}</td>
                  <td className="whitespace-nowrap py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {bill.payment_status === 'paid' && <>
                        <button type="button" onClick={() => setPrintBill(bill)} className="rounded border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:border-terracotta-700">Print</button>
                        <button type="button" onClick={() => startEditing(bill)} className="rounded border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:border-terracotta-700">Edit</button>
                        <button type="button" disabled={actionBillId === bill.id} onClick={() => cancelInvoice(bill)} className="rounded border border-rose-300 px-2.5 py-1.5 font-medium text-rose-700 hover:border-rose-600 disabled:opacity-60">{actionBillId === bill.id ? 'Cancelling…' : 'Cancel'}</button>
                      </>}
                    </div>
                  </td>
                </tr>
              ))}
              {!report.bills.length && <tr><td colSpan="7" className="py-8 text-center text-slate-500">No invoices in this date range.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}

      {editingBill && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !editBusy) setEditingBill(null) }}>
        <form role="dialog" aria-modal="true" aria-labelledby="edit-invoice-title" onSubmit={saveInvoice} className="max-h-[90vh] w-full max-w-6xl overflow-y-auto rounded-md bg-white p-5 shadow-xl">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><h2 id="edit-invoice-title" className="text-lg font-semibold text-slate-900">Edit {editingBill.bill_no}</h2></div>
            <button type="button" aria-label="Close editor" disabled={editBusy} onClick={() => setEditingBill(null)} className="px-2 text-xl leading-none text-slate-500 disabled:opacity-50">×</button>
          </div>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <section>
              <h3 className="mb-3 text-lg font-semibold text-slate-900">Select items</h3>
              {productsLoading ? <p className="py-8 text-center text-slate-500">Loading items…</p> : editProducts.length ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {editProducts.map((product) => <button key={product.id} type="button" disabled={editBusy} onClick={() => addInvoiceItem(product)} className="flex min-h-28 flex-col items-start justify-between border border-slate-200 bg-white p-4 text-left hover:border-terracotta-700 hover:bg-terracotta-50 disabled:opacity-50"><span className="font-semibold text-slate-900">{product.name}</span><span className="mt-3 tabular-nums text-sm text-slate-600">{money(product.price)}</span></button>)}
                </div>
              ) : <p className="border border-dashed border-slate-300 p-8 text-center text-slate-500">No active items available.</p>}
            </section>
            <aside className="h-fit border-t border-slate-200 pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <h3 className="text-lg font-semibold text-slate-900">Current bill</h3>
              {editItems.length ? <ul className="mt-4 divide-y divide-slate-200">
                {editItems.map((item) => {
                  const itemKey = item.orderItemId ?? item.clientKey
                  return <li key={itemKey} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0"><p className="truncate font-medium text-slate-800">{item.name}</p><p className="text-sm text-slate-500">{money(item.price)} each</p></div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" aria-label={`Decrease ${item.name} quantity`} disabled={editBusy} onClick={() => changeInvoiceQuantity(itemKey, -1)} className="h-8 w-8 border border-slate-300 font-semibold disabled:opacity-50">−</button>
                      <span className="w-6 text-center tabular-nums">{item.quantity}</span>
                      <button type="button" aria-label={`Increase ${item.name} quantity`} disabled={editBusy || Number(item.quantity) >= 999} onClick={() => changeInvoiceQuantity(itemKey, 1)} className="h-8 w-8 border border-slate-300 font-semibold disabled:opacity-50">+</button>
                    </div>
                  </li>
                })}
              </ul> : <p className="py-8 text-sm text-slate-500">Choose an item to add it to the bill.</p>}
              <div className="flex justify-between border-t border-slate-300 py-4 text-lg font-bold"><span>Total</span><span className="tabular-nums">{money(editedTotal)}</span></div>
              <p className="text-sm text-slate-500">Payment method: {editingBill.payment_method === 'split' ? 'CASH + UPI' : editingBill.payment_method.toUpperCase()}</p>
            </aside>
          </div>
          {editError && <p role="alert" className="mt-3 text-sm text-rose-700">{editError}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" disabled={editBusy} onClick={() => setEditingBill(null)} className="rounded border border-slate-300 px-4 py-2 font-medium text-slate-700 disabled:opacity-60">Close</button>
            <button type="submit" disabled={editBusy || !editItems.length} className="rounded bg-terracotta-700 px-4 py-2 font-semibold text-white disabled:opacity-60">{editBusy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      </div>}

      {printBill && <article className="receipt mx-auto max-w-lg bg-white p-6 text-slate-900 print:max-w-none print:p-0">
        <div className="receipt-header">
          <div className="receipt-brand"><h2>Samruddhi</h2><p>Bobbatlu</p></div>
          <div className="receipt-meta">
            <p><strong>Invoice:</strong> {printBill.bill_no}</p>
            <p><strong>Date:</strong> {new Date(printBill.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>
            <p><strong>Time:</strong> {new Date(printBill.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</p>
            <p><strong>Status:</strong> {printBill.payment_status === 'cancelled' ? 'CANCELLED' : 'PAID'}</p>
            <p><strong>Payment:</strong> {printBill.payment_method === 'split' ? 'CASH + UPI' : printBill.payment_method.toUpperCase()}</p>
            {printBill.payment_method === 'split' && <><p><strong>Cash:</strong> {money(printBill.cash_amount)}</p><p><strong>UPI:</strong> {money(printBill.upi_amount)}</p></>}
          </div>
        </div>
        <hr className="receipt-rule" />
        <div className="receipt-items">
          <div className="receipt-item receipt-item-heading"><strong>Item</strong><strong>Qty</strong><strong>Amount</strong></div>
          {printBill.items.map((item) => <div key={item.orderItemId} className="receipt-item"><strong>{item.name}</strong><strong>{item.quantity}</strong><strong>{money(item.lineTotal)}</strong></div>)}
        </div>
        <div className="receipt-total"><strong>Total</strong><strong>{money(printBill.total)}</strong></div>
        {printBill.payment_status === 'cancelled' && <p className="receipt-thanks">CANCELLED</p>}
        <p className="receipt-thanks">Thank you</p>
      </article>}
    </section>
  )
}