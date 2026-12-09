import { Router } from 'express'
import { pool } from './db.js'

const router = Router()

router.get('/products', async (_request, response, next) => {
  try {
    const result = await pool.query(
      'SELECT id, name, price FROM products WHERE is_active = TRUE ORDER BY name',
    )
    return response.json(result.rows)
  } catch (error) {
    return next(error)
  }
})

router.post('/products', async (request, response, next) => {
  try {
    const name = typeof request.body.name === 'string' ? request.body.name.trim() : ''
    const price = Number(request.body.price)
    if (!name || name.length > 255 || !Number.isFinite(price) || price <= 0) {
      return response.status(422).json({ message: 'Enter an item name and a price greater than zero.' })
    }

    const result = await pool.query(
      'INSERT INTO products (name, price) VALUES ($1, $2) RETURNING id, name, price',
      [name, price.toFixed(2)],
    )
    return response.status(201).json(result.rows[0])
  } catch (error) {
    return next(error)
  }
})

router.put('/products/:id', async (request, response, next) => {
  try {
    const id = String(request.params.id)
    const name = typeof request.body.name === 'string' ? request.body.name.trim() : ''
    const price = Number(request.body.price)
    if (!/^\d+$/.test(id) || !name || name.length > 255 || !Number.isFinite(price) || price <= 0) {
      return response.status(422).json({ message: 'Enter an item name and a price greater than zero.' })
    }

    const result = await pool.query(
      `UPDATE products
       SET name = $1, price = $2, updated_at = NOW()
       WHERE id = $3 AND is_active = TRUE
       RETURNING id, name, price`,
      [name, price.toFixed(2), id],
    )
    if (!result.rowCount) {
      return response.status(404).json({ message: 'Item not found.' })
    }
    return response.json(result.rows[0])
  } catch (error) {
    return next(error)
  }
})

router.delete('/products/:id', async (request, response, next) => {
  try {
    const id = String(request.params.id)
    if (!/^\d+$/.test(id)) {
      return response.status(422).json({ message: 'Invalid item ID.' })
    }

    const result = await pool.query(
      `UPDATE products
       SET is_active = FALSE, updated_at = NOW()
       WHERE id = $1 AND is_active = TRUE
       RETURNING id, name, price`,
      [id],
    )
    if (!result.rowCount) {
      return response.status(404).json({ message: 'Item not found.' })
    }
    return response.status(204).send()
  } catch (error) {
    return next(error)
  }
})

router.post('/orders', async (request, response, next) => {
  const items = request.body.items
  const paymentMethod = request.body.paymentMethod
  if (!Array.isArray(items) || !items.length || !['cash', 'upi', 'split'].includes(paymentMethod)) {
    return response.status(422).json({ message: 'Add items and select Cash, UPI, or Split.' })
  }

  const quantities = new Map()
  for (const item of items) {
    const productId = String(item.productId ?? '')
    const quantity = Number(item.quantity)
    if (!/^\d+$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      return response.status(422).json({ message: 'One or more item quantities are invalid.' })
    }
    quantities.set(productId, (quantities.get(productId) || 0) + quantity)
  }

  const client = await pool.connect()
  try {
    const productResult = await client.query(
      'SELECT id, name, price FROM products WHERE is_active = TRUE AND id = ANY($1::bigint[])',
      [[...quantities.keys()]],
    )
    if (productResult.rowCount !== quantities.size) {
      return response.status(422).json({ message: 'An item is no longer available. Refresh the item list.' })
    }

    const lines = productResult.rows.map((product) => {
      const quantity = quantities.get(String(product.id))
      const unitCents = Math.round(Number(product.price) * 100)
      return { product, quantity, lineCents: unitCents * quantity }
    })
    const totalCents = lines.reduce((sum, line) => sum + line.lineCents, 0)
    const cashAmount = Number(request.body.cashAmount)
    const upiAmount = Number(request.body.upiAmount)
    const isValidAmount = (amount) => Number.isFinite(amount)
      && amount >= 0
      && Math.abs(amount * 100 - Math.round(amount * 100)) < 0.000001
    let cashCents
    let upiCents

    if (paymentMethod === 'cash') {
      cashCents = totalCents
      upiCents = 0
    } else if (paymentMethod === 'upi') {
      cashCents = 0
      upiCents = totalCents
    } else {
      if (!isValidAmount(cashAmount) || !isValidAmount(upiAmount)) {
        return response.status(422).json({ message: 'Enter valid cash and UPI amounts.' })
      }
      cashCents = Math.round(cashAmount * 100)
      upiCents = Math.round(upiAmount * 100)
      if (cashCents <= 0 || upiCents <= 0 || cashCents + upiCents !== totalCents) {
        return response.status(422).json({ message: 'Cash and UPI amounts must both be greater than zero and add up to the bill total.' })
      }
    }

    await client.query('BEGIN')
    const invoiceSequence = await client.query(
      `INSERT INTO invoice_sequences (sale_date, last_number)
       VALUES ((NOW() AT TIME ZONE 'Asia/Kolkata')::date, 1)
       ON CONFLICT (sale_date)
       DO UPDATE SET last_number = invoice_sequences.last_number + 1
       RETURNING sale_date::text, last_number`,
    )
    const { sale_date: saleDate, last_number: invoiceNumber } = invoiceSequence.rows[0]
    const billNo = `INV-${saleDate.replaceAll('-', '')}-${invoiceNumber}`
    const orderResult = await client.query(
      `INSERT INTO orders (bill_no, user_id, subtotal, tax, total, payment_method, cash_amount, upi_amount, payment_status)
       VALUES ($1, $2, $3, 0, $3, $4, $5, $6, $7)
       RETURNING id, bill_no, subtotal, total, payment_method, cash_amount, upi_amount, payment_status, created_at`,
      [
        billNo,
        request.user.id,
        (totalCents / 100).toFixed(2),
        paymentMethod,
        (cashCents / 100).toFixed(2),
        (upiCents / 100).toFixed(2),
        'paid',
      ],
    )
    const order = orderResult.rows[0]
    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, name, price, qty, line_total)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, line.product.id, line.product.name, line.product.price, line.quantity, (line.lineCents / 100).toFixed(2)],
      )
    }
    await client.query('COMMIT')

    return response.status(201).json({
      ...order,
      invoice_number: invoiceNumber,
      items: lines.map(({ product, quantity, lineCents }) => ({
        name: product.name,
        price: product.price,
        quantity,
        lineTotal: (lineCents / 100).toFixed(2),
      })),
    })
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    return next(error)
  } finally {
    client.release()
  }
})

router.put('/orders/:id', async (request, response, next) => {
  const orderId = String(request.params.id)
  const items = request.body.items
  if (!/^\d+$/.test(orderId) || !Array.isArray(items) || !items.length) {
    return response.status(422).json({ message: 'Invoice items are invalid.' })
  }

  const requestedItems = new Map()
  const newItems = []
  for (const item of items) {
    const hasOrderItemId = item.orderItemId !== undefined && item.orderItemId !== null
    const hasProductId = item.productId !== undefined && item.productId !== null
    const itemId = String(item.orderItemId ?? '')
    const productId = String(item.productId ?? '')
    const quantity = Number(item.quantity)
    if (hasOrderItemId === hasProductId || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      return response.status(422).json({ message: 'Invoice items are invalid.' })
    }
    if (hasOrderItemId) {
      if (!/^\d+$/.test(itemId) || requestedItems.has(itemId)) {
        return response.status(422).json({ message: 'Invoice items are invalid.' })
      }
      requestedItems.set(itemId, quantity)
    } else {
      if (!/^\d+$/.test(productId)) {
        return response.status(422).json({ message: 'Invoice items are invalid.' })
      }
      newItems.push({ productId, quantity })
    }
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])
    if (!orderResult.rowCount) {
      await client.query('ROLLBACK')
      return response.status(404).json({ message: 'Invoice not found.' })
    }
    const order = orderResult.rows[0]
    if (order.payment_status !== 'paid') {
      await client.query('ROLLBACK')
      return response.status(409).json({ message: 'Only paid invoices can be edited.' })
    }

    const itemResult = await client.query('SELECT id, price FROM order_items WHERE order_id = $1 FOR UPDATE', [orderId])
    const existingItemIds = new Set(itemResult.rows.map((item) => String(item.id)))
    if ([...requestedItems.keys()].some((itemId) => !existingItemIds.has(itemId))) {
      await client.query('ROLLBACK')
      return response.status(422).json({ message: 'Invoice items have changed. Reload the report and try again.' })
    }

    const productIds = [...new Set(newItems.map((item) => item.productId))]
    const productResult = productIds.length
      ? await client.query('SELECT id, name, price FROM products WHERE is_active = TRUE AND id = ANY($1::bigint[])', [productIds])
      : { rows: [] }
    if (productResult.rows.length !== productIds.length) {
      await client.query('ROLLBACK')
      return response.status(422).json({ message: 'An added item is no longer available. Refresh the item list.' })
    }
    const productsById = new Map(productResult.rows.map((product) => [String(product.id), product]))

    let totalCents = 0
    for (const item of itemResult.rows) {
      const quantity = requestedItems.get(String(item.id))
      if (quantity === undefined) {
        await client.query('DELETE FROM order_items WHERE id = $1', [item.id])
        continue
      }
      const lineCents = Math.round(Number(item.price) * 100) * quantity
      totalCents += lineCents
      await client.query(
        'UPDATE order_items SET qty = $1, line_total = $2, updated_at = NOW() WHERE id = $3',
        [quantity, (lineCents / 100).toFixed(2), item.id],
      )
    }
    for (const item of newItems) {
      const product = productsById.get(item.productId)
      const lineCents = Math.round(Number(product.price) * 100) * item.quantity
      totalCents += lineCents
      await client.query(
        `INSERT INTO order_items (order_id, product_id, name, price, qty, line_total)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orderId, product.id, product.name, product.price, item.quantity, (lineCents / 100).toFixed(2)],
      )
    }
    if (totalCents <= 0) {
      await client.query('ROLLBACK')
      return response.status(422).json({ message: 'An invoice must contain at least one item.' })
    }
    if (order.payment_method === 'split' && totalCents < 2) {
      await client.query('ROLLBACK')
      return response.status(422).json({ message: 'A split-payment invoice total must be at least ₹0.02.' })
    }

    let cashCents = 0
    let upiCents = 0
    if (order.payment_method === 'cash') {
      cashCents = totalCents
    } else if (order.payment_method === 'upi') {
      upiCents = totalCents
    } else {
      const previousTotalCents = Math.round(Number(order.total) * 100)
      cashCents = Math.min(totalCents - 1, Math.max(1, Math.round(totalCents * Number(order.cash_amount) * 100 / previousTotalCents)))
      upiCents = totalCents - cashCents
    }

    const updatedOrder = await client.query(
      `UPDATE orders
       SET subtotal = $1, tax = 0, total = $1, cash_amount = $2, upi_amount = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, bill_no, created_at, payment_method, cash_amount, upi_amount, total, payment_status`,
      [(totalCents / 100).toFixed(2), (cashCents / 100).toFixed(2), (upiCents / 100).toFixed(2), orderId],
    )
    await client.query('COMMIT')
    return response.json(updatedOrder.rows[0])
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    return next(error)
  } finally {
    client.release()
  }
})

router.post('/orders/:id/cancel', async (request, response, next) => {
  try {
    const orderId = String(request.params.id)
    if (!/^\d+$/.test(orderId)) {
      return response.status(422).json({ message: 'Invalid invoice ID.' })
    }
    const result = await pool.query(
      `UPDATE orders
       SET payment_status = 'cancelled', updated_at = NOW()
       WHERE id = $1 AND payment_status = 'paid'
       RETURNING id, payment_status`,
      [orderId],
    )
    if (!result.rowCount) {
      return response.status(409).json({ message: 'Invoice is not available to cancel.' })
    }
    return response.json(result.rows[0])
  } catch (error) {
    return next(error)
  }
})

router.get('/reports', async (request, response, next) => {
  try {
    const { from, to } = request.query
    const validDate = (value) => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
    if (!validDate(from) || !validDate(to)) {
      return response.status(422).json({ message: 'Choose a valid start date and end date.' })
    }
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
    if (days < 0 || days > 30) {
      return response.status(422).json({ message: 'Reports can cover a maximum of 31 days.' })
    }

    const result = await pool.query(
      `SELECT COUNT(*)::int AS sale_count,
              COUNT(*) FILTER (WHERE cash_amount > 0)::int AS cash_sale_count,
              COALESCE(SUM(cash_amount), 0)::numeric(12, 2) AS cash_total,
              COUNT(*) FILTER (WHERE upi_amount > 0)::int AS upi_sale_count,
              COALESCE(SUM(upi_amount), 0)::numeric(12, 2) AS upi_total
       FROM orders
       WHERE payment_status = 'paid'
         AND created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND created_at < (($2::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Kolkata')`,
      [from, to],
    )
    const dailyResult = await pool.query(
      `SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS sale_date,
              COUNT(*)::int AS sale_count,
              COUNT(*) FILTER (WHERE cash_amount > 0)::int AS cash_sale_count,
              COALESCE(SUM(cash_amount), 0)::numeric(12, 2) AS cash_total,
              COUNT(*) FILTER (WHERE upi_amount > 0)::int AS upi_sale_count,
              COALESCE(SUM(upi_amount), 0)::numeric(12, 2) AS upi_total,
              COALESCE(SUM(total), 0)::numeric(12, 2) AS total
       FROM orders
       WHERE payment_status = 'paid'
         AND created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND created_at < (($2::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Kolkata')
       GROUP BY sale_date
       ORDER BY sale_date`,
      [from, to],
    )
    const billsResult = await pool.query(
      `SELECT orders.id, orders.bill_no, orders.created_at, orders.payment_method,
              orders.cash_amount, orders.upi_amount, orders.total, orders.payment_status,
              COALESCE(
                json_agg(json_build_object(
                  'orderItemId', order_items.id,
                  'productId', order_items.product_id,
                  'name', order_items.name,
                  'price', order_items.price,
                  'quantity', order_items.qty,
                  'lineTotal', order_items.line_total
                ) ORDER BY order_items.id) FILTER (WHERE order_items.id IS NOT NULL),
                '[]'::json
              ) AS items
       FROM orders
       LEFT JOIN order_items ON order_items.order_id = orders.id
      WHERE orders.payment_status IN ('paid', 'cancelled')
         AND orders.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND orders.created_at < (($2::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Kolkata')
       GROUP BY orders.id
       ORDER BY orders.created_at DESC, orders.id DESC`,
      [from, to],
    )
    const totals = result.rows[0]
    const summary = {
      cash: { saleCount: totals.cash_sale_count, total: Number(totals.cash_total) },
      upi: { saleCount: totals.upi_sale_count, total: Number(totals.upi_total) },
    }
    return response.json({
      from,
      to,
      summary,
      totalSales: summary.cash.total + summary.upi.total,
      saleCount: totals.sale_count,
      daily: dailyResult.rows.map((row) => ({
        sale_date: row.sale_date,
        saleCount: row.sale_count,
        cashSaleCount: row.cash_sale_count,
        cashTotal: Number(row.cash_total),
        upiSaleCount: row.upi_sale_count,
        upiTotal: Number(row.upi_total),
        total: Number(row.total),
      })),
      bills: billsResult.rows.map((row) => ({
        ...row,
        cash_amount: Number(row.cash_amount),
        upi_amount: Number(row.upi_amount),
        total: Number(row.total),
      })),
    })
  } catch (error) {
    return next(error)
  }
})

export default router