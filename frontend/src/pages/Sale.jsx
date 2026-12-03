import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import api from '../api'

const money = (amount) => `₹${Number(amount).toFixed(2)}`
const upiId = import.meta.env.VITE_UPI_ID?.trim()

export default function Sale() {
  const [items, setItems] = useState([])
  const [cart, setCart] = useState([])
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [splitCash, setSplitCash] = useState('')
  const [splitUpi, setSplitUpi] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [printWhenReady, setPrintWhenReady] = useState(false)

  async function loadItems() {
    const { data } = await api.get('/store/products')
    setItems(data)
  }

  useEffect(() => {
    loadItems().catch(() => setError('Could not load items. Check the server connection.'))
  }, [])

  useEffect(() => {
    if (!receipt || !printWhenReady) return undefined
    const timer = setTimeout(() => {
      window.print()
      setPrintWhenReady(false)
    }, 150)
    return () => clearTimeout(timer)
  }, [receipt, printWhenReady])

  function addToCart(item) {
    setReceipt(null)
    setCart((current) => {
      const existing = current.find((entry) => entry.id === item.id)
      if (existing) return current.map((entry) => entry.id === item.id ? { ...entry, quantity: entry.quantity + 1 } : entry)
      return [...current, { ...item, quantity: 1 }]
    })
  }

  function changeQuantity(id, difference) {
    setCart((current) => current
      .map((entry) => entry.id === id ? { ...entry, quantity: entry.quantity + difference } : entry)
      .filter((entry) => entry.quantity > 0))
  }

  const total = cart.reduce((sum, item) => sum + Math.round(Number(item.price) * 100) * item.quantity, 0) / 100
  const totalCents = Math.round(total * 100)
  const splitCashCents = Number.isFinite(Number(splitCash)) ? Math.round(Number(splitCash) * 100) : -1
  const splitUpiCents = Number.isFinite(Number(splitUpi)) ? Math.round(Number(splitUpi) * 100) : -1
  const splitAmountsUseCents = Math.abs(Number(splitCash) * 100 - splitCashCents) < 0.000001
    && Math.abs(Number(splitUpi) * 100 - splitUpiCents) < 0.000001
  const splitPaymentValid = splitCash.trim() !== ''
    && splitUpi.trim() !== ''
    && splitCashCents > 0
    && splitUpiCents > 0
    && splitAmountsUseCents
    && splitCashCents + splitUpiCents === totalCents
  const upiAmount = paymentMethod === 'upi' ? total : paymentMethod === 'split' ? splitUpiCents / 100 : 0
  const upiPaymentLink = upiId && upiAmount > 0 && (paymentMethod !== 'split' || splitPaymentValid)
    ? `upi://pay?${new URLSearchParams({ pa: upiId, am: upiAmount.toFixed(2), cu: 'INR', tn: 'Store POS sale' })}`
    : ''
  const upiConfigMissing = (paymentMethod === 'upi' || (paymentMethod === 'split' && splitUpiCents > 0)) && !upiId

  async function completeSale() {
    setError('')
    setBusy(true)
    try {
      const { data } = await api.post('/store/orders', {
        paymentMethod,
        cashAmount: paymentMethod === 'cash' ? total : paymentMethod === 'split' ? splitCashCents / 100 : 0,
        upiAmount: paymentMethod === 'upi' ? total : paymentMethod === 'split' ? splitUpiCents / 100 : 0,
        items: cart.map((item) => ({ productId: item.id, quantity: item.quantity })),
      })
      setCart([])
      setReceipt(data)
      setPrintWhenReady(true)
    } catch (requestError) {
      const serverMessage = requestError.response?.data?.message
      const failureDetail = requestError.response
        ? `Sale save failed (HTTP ${requestError.response.status}): ${requestError.message}`
        : requestError.message || 'No response from the sales server.'
      setError(serverMessage || `Could not save the sale: ${failureDetail}`)
    } finally {
      setBusy(false)
    }
  }

  function startNewSale() {
    setReceipt(null)
    setPaymentMethod('cash')
    setSplitCash('')
    setSplitUpi('')
    setError('')
  }

  function selectPaymentMethod(method) {
    setPaymentMethod(method)
  }

  return (
    <section className="sale-page mx-auto max-w-6xl">
      <header className="mb-6 border-b border-slate-200 pb-4 print:hidden">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-terracotta-700">Checkout</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900">New sale</h1>
      </header>

      {error && <p role="alert" className="mb-4 text-sm text-rose-700 print:hidden">{error}</p>}

      {receipt ? (
        <article className="receipt mx-auto max-w-lg bg-white p-6 text-slate-900 print:max-w-none print:p-0">
          <div className="receipt-header">
            <div className="receipt-brand">
              <h2>Samruddhi</h2>
              <p>Bobbatlu</p>
            </div>
            <div className="receipt-meta">
              <p><strong>Invoice:</strong> {receipt.invoice_number ?? receipt.bill_no}</p>
              <p><strong>Date:</strong> {new Date(receipt.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>
              <p><strong>Time:</strong> {new Date(receipt.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</p>
              <p><strong>Payment:</strong> {receipt.payment_method === 'split' ? 'CASH + UPI' : receipt.payment_method.toUpperCase()}</p>
              {receipt.payment_method === 'split' && <>
                <p><strong>Cash:</strong> {money(receipt.cash_amount)}</p>
                <p><strong>UPI:</strong> {money(receipt.upi_amount)}</p>
              </>}
            </div>
          </div>
          <hr className="receipt-rule" />
          <div className="receipt-items">
            <div className="receipt-item receipt-item-heading">
              <strong>Item</strong><strong>Qty</strong><strong>Amount</strong>
            </div>
            {receipt.items.map((item, index) => (
              <div key={`${item.name}-${index}`} className="receipt-item">
                <strong>{item.name}</strong><strong>{item.quantity}</strong><strong>{money(item.lineTotal)}</strong>
              </div>
            ))}
          </div>
          <div className="receipt-total"><strong>Total paid</strong><strong>{money(receipt.total)}</strong></div>
          <p className="receipt-thanks">Thank you</p>
          <div className="mt-6 flex justify-center gap-3 print:hidden">
            <button onClick={() => window.print()} className="rounded-md bg-terracotta-700 px-5 py-2.5 font-semibold text-white">Print receipt</button>
            <button onClick={startNewSale} className="rounded-md border border-slate-300 px-5 py-2.5 font-semibold text-slate-700">New sale</button>
          </div>
        </article>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="print:hidden">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Select items</h2>
              <button onClick={() => loadItems().catch(() => setError('Could not refresh items.'))} className="text-sm font-medium text-terracotta-800">Refresh</button>
            </div>
            {items.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {items.map((item) => (
                  <button key={item.id} onClick={() => addToCart(item)} className="flex min-h-28 flex-col items-start justify-between border border-slate-200 bg-white p-4 text-left hover:border-terracotta-700 hover:bg-terracotta-50">
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className="mt-3 tabular-nums text-sm text-slate-600">{money(item.price)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="border border-dashed border-slate-300 p-8 text-center text-slate-500">Add items in Menu to start a sale.</p>}
            {(paymentMethod === 'upi' || paymentMethod === 'split') && (
              <div className="mt-8 flex justify-center">
                <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
                  {upiConfigMissing ? (
                    <p role="alert" className="text-sm text-rose-700">Set VITE_UPI_ID in frontend/.env to generate a UPI QR code.</p>
                  ) : !cart.length ? (
                    <p></p>
                  ) : upiPaymentLink ? (
                    <>
                      <p className="mb-4 text-lg font-semibold text-slate-800">Scan to pay {money(upiAmount)} via UPI</p>
                      <QRCodeSVG value={upiPaymentLink} size={280} className="mx-auto h-auto max-w-full" />
                      <p className="mt-4 break-all text-sm text-slate-600">{upiId}</p>
                      <p className="mt-2 text-sm text-slate-500">Verify payment in your UPI app before saving the sale.</p>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500"></p>
                  )}
                </div>
              </div>
            )}
          </section>

          <aside className="h-fit border-t border-slate-200 pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0 print:hidden">
            <h2 className="text-lg font-semibold text-slate-900">Current bill</h2>
            {cart.length ? <ul className="mt-4 divide-y divide-slate-200">
              {cart.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0"><p className="truncate font-medium text-slate-800">{item.name}</p><p className="text-sm text-slate-500">{money(item.price)} each</p></div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button aria-label={`Decrease ${item.name} quantity`} onClick={() => changeQuantity(item.id, -1)} className="h-8 w-8 border border-slate-300 font-semibold">−</button>
                    <span className="w-6 text-center tabular-nums">{item.quantity}</span>
                    <button aria-label={`Increase ${item.name} quantity`} onClick={() => changeQuantity(item.id, 1)} className="h-8 w-8 border border-slate-300 font-semibold">+</button>
                  </div>
                </li>
              ))}
            </ul> : <p className="py-8 text-sm text-slate-500">Choose an item to add it to the bill.</p>}

            <div className="flex justify-between border-t border-slate-300 py-4 text-lg font-bold"><span>Total</span><span>{money(total)}</span></div>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-slate-700">Payment method</legend>
              <div className="grid grid-cols-3 gap-2">
                {['cash', 'upi', 'split'].map((method) => (
                  <button key={method} type="button" aria-pressed={paymentMethod === method} disabled={busy} onClick={() => selectPaymentMethod(method)} className={`rounded-md border px-3 py-2.5 font-semibold disabled:opacity-60 ${paymentMethod === method ? 'border-terracotta-700 bg-terracotta-50 text-terracotta-900' : 'border-slate-300 text-slate-600'}`}>{method.toUpperCase()}</button>
                ))}
              </div>
            </fieldset>
            {paymentMethod === 'split' && <div className="mt-4 space-y-3">
              <label className="block text-sm font-medium text-slate-700">Cash amount
                <input type="number" min="0.01" step="0.01" max={total} value={splitCash} onChange={(event) => setSplitCash(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" placeholder="0.00" />
              </label>
              <label className="block text-sm font-medium text-slate-700">UPI amount
                <input type="number" min="0.01" step="0.01" max={total} value={splitUpi} onChange={(event) => setSplitUpi(event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5" placeholder="0.00" />
              </label>
              <p className={`text-sm ${splitPaymentValid ? 'text-emerald-700' : 'text-slate-500'}`} aria-live="polite">
                {splitPaymentValid
                  ? `Split total: ${money((splitCashCents + splitUpiCents) / 100)}`
                  : `Cash and UPI must add up to ${money(total)}.`}
              </p>
            </div>}
            <button disabled={!cart.length || busy || upiConfigMissing || (paymentMethod === 'split' && !splitPaymentValid)} onClick={() => completeSale()} className="mt-4 w-full rounded-md bg-terracotta-700 px-4 py-3 font-semibold text-white hover:bg-terracotta-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Saving sale…' : 'Save & Print'}</button>
          </aside>
        </div>
      )}
    </section>
  )
}
