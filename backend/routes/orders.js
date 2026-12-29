const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const Promotion = require('../models/Promotion');
const Setting = require('../models/Setting');
const Counter = require('../models/Counter');
const adminAuth = require('../middleware/adminAuth');
const sendWebhook = require('../utils/webhook');
const { adjustStock } = require('../utils/inventory');
const { orderQueue } = require('../utils/queue');
const { evaluateCartPromotions } = require('./promotions');
const {
  normalizeCustomerDigits,
  calcTotals,
  resolveShippingFeeAndCarrier,
  buildOrderLookupQuery,
  buildOrderListQuery,
  buildMonthlyOrdersQuery,
  reconcileOrderItemStockDiff,
  resolveNewOrderWebhookEvent
} = require('../services/orderService');
const {
  buildBulkInvoiceHtml,
  renderBulkPdfViaPdfBolt,
  buildSingleInvoiceImageHtml,
  renderSingleInvoiceImageViaSnapRender,
  buildSingleInvoicePreviewHtml
} = require('../services/invoiceExportService');
const {
  generateTrackingToken,
  isValidTrackingToken,
  ensureOrderTrackingLink,
  buildPublicTrackingPayload
} = require('../services/trackingService');

// ── Public ──────────────────────────────────────────────

// POST /api/orders — create order (public from storefront OR admin)
router.post('/', async (req, res) => {
  try {
    const { customer, items, paymentMethod, discount = 0, paidAmount = 0 } = req.body;
    normalizeCustomerDigits(customer);

    if (!customer || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Customer info and at least one item are required' });
    }
    if (!customer.name || !customer.phone || !customer.address || !customer.government) {
      return res.status(400).json({ error: 'Customer name, phone, address, and government are required' });
    }
    if (!paymentMethod) {
      return res.status(400).json({ error: 'Valid payment method is required' });
    }

    // Shipping fee and Carrier resolution (server-side authority)
    let carrier = 'egyptpost';
    let shippingFee = 0;

    try {
      const resolved = await resolveShippingFeeAndCarrier(customer, 'egyptpost', undefined);
      carrier = 'egyptpost';
      shippingFee = resolved.shippingFee;
    } catch (e) {
      const defaultFees = require('../config/shipping');
      shippingFee = defaultFees[customer.government] || 85;
    }

    if (shippingFee === 0 && !customer.government) {
      return res.status(400).json({ error: `Unknown government: ${customer.government}` });
    }

    // Evaluate promotions server-side to prevent spoofing
    let finalDiscount = discount || 0;
    let appliedPromotionId = null;
    let appliedPromotionName = null;
    let appliedPromotionRewards = [];
    let appliedPromotionRewardText = '';
    try {
      const promoResult = await evaluateCartPromotions(items);

      if (promoResult.appliedPromotion) {
        appliedPromotionId = promoResult.appliedPromotion._id || null;
        appliedPromotionName = promoResult.appliedPromotion.name;
      }
      if (Array.isArray(promoResult.rewardTexts) && promoResult.rewardTexts.length > 0) {
        appliedPromotionRewards = promoResult.rewardTexts;
        appliedPromotionRewardText = promoResult.rewardText || promoResult.rewardTexts.join(' و ');
      }

      if (promoResult.totalDiscount > finalDiscount) {
        finalDiscount = promoResult.totalDiscount;
      }
      if (promoResult.freeShipping) {
        shippingFee = 0;
      }

      for (const item of items) {
        if (item.isFreeGift) {
          let isValidGift = false;
          promoResult.unlockedGifts.forEach(g => {
            if (g.type === 'CHOICE' && g.products.some(p => p.id.toString() === item.productId.toString())) {
              isValidGift = true;
            }
          });

          if (isValidGift) {
            item.unitPrice = 0;
            item.price = 0;
            item.basePrice = 0;
            item.discount = 0;
          } else {
            throw new Error(`The free gift "${item.name}" is no longer eligible. Please review your cart.`);
          }
        }
      }
    } catch (e) {
      console.error('Error evaluating promotions during checkout:', e);
      if (e.message.includes('free gift')) {
        return res.status(400).json({ error: e.message });
      }
    }

    const { totalPrice } = calcTotals(items, shippingFee, finalDiscount);

    const counter = await Counter.findByIdAndUpdate(
      'orderSeq',
      { $inc: { seq: 1 } },
      { returnDocument: 'after', upsert: true }
    );
    const generatedOrderId = `Order-${counter.seq}`;

    const order = new Order({
      orderId: generatedOrderId,
      customer,
      items,
      discount: finalDiscount,
      appliedPromotionId,
      appliedPromotionName,
      appliedPromotionRewards,
      appliedPromotionRewardText,
      totalPrice,
      shippingFee,
      paymentMethod,
      carrier,
      paidAmount: Number(paidAmount) || 0,
      paid: (Number(paidAmount) || 0) >= totalPrice,
      paidAt: (Number(paidAmount) || 0) > 0 ? new Date() : undefined,
      processingStatus: 'pending',
      trackingToken: generateTrackingToken()
    });

    await order.save();

    // Decrease stock
    for (const item of items) {
      try {
        await adjustStock(item.productId, item.selectedOptions, -item.quantity);
      } catch (err) {
        console.error(`[Inventory] Failed to decrease stock for ${item.productId}:`, err.message);
      }
    }

    // Background processing (Notifications, Webhooks, etc.)
    await orderQueue.add('process_new_order', { order: order.toObject() });

    res.status(201).json(order);
  } catch (err) {
    console.error('Order creation error:', err);
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Failed to create order' });
  }
});

// GET /api/orders/track/:token — privacy-safe public order tracking (unguessable 128-bit token)
router.get('/track/:token', async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!isValidTrackingToken(token)) {
      return res.status(404).json({ error: 'الطلب غير موجود أو الرابط غير صالح' });
    }
    const order = await Order.findOne({ trackingToken: { $eq: token } }).lean();
    if (!order) {
      return res.status(404).json({ error: 'الطلب غير موجود أو الرابط غير صالح' });
    }
    res.json(buildPublicTrackingPayload(order));
  } catch (err) {
    console.error('Order tracking error:', err);
    res.status(500).json({ error: 'Failed to load order tracking' });
  }
});

// POST /api/orders/track/:token/cancel — customer self-cancellation for pending, unpaid orders only
router.post('/track/:token/cancel', async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!isValidTrackingToken(token)) {
      return res.status(404).json({ error: 'الطلب غير موجود أو الرابط غير صالح' });
    }

    // Atomic transition prevents double stock restoration on concurrent requests
    const updated = await Order.findOneAndUpdate(
      {
        trackingToken: { $eq: token },
        status: 'pending',
        paid: { $ne: true },
        $or: [{ paidAmount: { $exists: false } }, { paidAmount: null }, { paidAmount: { $lte: 0 } }]
      },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' }
    );

    if (!updated) {
      const existing = await Order.findOne({ trackingToken: { $eq: token } }).lean();
      if (!existing) {
        return res.status(404).json({ error: 'الطلب غير موجود أو الرابط غير صالح' });
      }
      if (existing.status === 'cancelled') {
        return res.json({ message: 'Order already cancelled', order: buildPublicTrackingPayload(existing) });
      }
      return res.status(409).json({ error: 'لا يمكن إلغاء الطلب بعد تأكيد الدفع أو بدء التجهيز، يرجى التواصل معنا عبر واتساب.' });
    }

    for (const item of updated.items) {
      try {
        await adjustStock(item.productId, item.selectedOptions, item.quantity);
      } catch (stockErr) {
        console.error(`[Inventory] Failed to restore stock on self-cancel for ${item.productId}:`, stockErr.message);
      }
    }

    res.json({ message: 'Order cancelled', order: buildPublicTrackingPayload(updated.toObject()) });

    (async () => {
      try {
        await sendWebhook('order.cancelled', updated.toObject());
      } catch (whErr) {
        console.error('[Webhook] Self-cancel background fail:', whErr.message);
      }
    })();
  } catch (err) {
    console.error('Order self-cancel error:', err);
    res.status(500).json({ error: 'Failed to cancel order' });
  }
});

// GET /api/orders/public/:orderId — single order (public for storefront)
router.get('/public/:orderId', async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// POST /api/orders/public/:orderId/transfer-info — public endpoint to update transfer info
router.post('/public/:orderId/transfer-info', async (req, res) => {
  try {
    const { transferNumber, transferNotes, transferScreenshot } = req.body;

    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (transferNumber !== undefined) order.transferNumber = transferNumber;
    if (transferScreenshot !== undefined) order.transferScreenshot = transferScreenshot;
    if (transferNotes !== undefined) order.transferNotes = transferNotes;

    await order.save();

    if (transferScreenshot && typeof transferScreenshot === 'string' && transferScreenshot.trim()) {
      sendWebhook('order.created', order.toObject()).catch(err => {
        console.error('Failed to trigger webhook on transfer screenshot upload:', err);
      });
    }

    res.json({ success: true, order });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update transfer info' });
  }
});

// ── Admin — Invoice Export ──────────────────────────────

// GET /api/orders/bulk/download-pdf — Bulk PDF download using PDFBolt
router.get('/bulk/download-pdf', adminAuth, async (req, res) => {
  try {
    const orders = await Order.find({ archived: { $ne: true }, status: { $ne: 'cancelled' }, paidAmount: { $gt: 0 } }).sort({ createdAt: 1 });
    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    const settings = globalSettings ? globalSettings.value : {};

    const fullHtml = await buildBulkInvoiceHtml(orders, settings, { includeImages: true });
    const pdfBuffer = await renderBulkPdfViaPdfBolt(fullHtml);

    res.setHeader('Content-Type', 'application/pdf');
    const d = new Date();
    const filename = `Invoices_${d.getDate()}-${d.getMonth() + 1}.pdf`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Bulk PDF Generation Error:', err);
    res.status(500).send('Failed to generate bulk PDF: ' + err.message);
  }
});

// GET /api/orders/bulk/invoice-html — Bulk HTML for browser printing
router.get('/bulk/invoice-html', adminAuth, async (req, res) => {
  try {
    const orders = await Order.find({ archived: { $ne: true }, status: { $ne: 'cancelled' }, paidAmount: { $gt: 0 } }).sort({ createdAt: -1 });
    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    const settings = globalSettings ? globalSettings.value : {};

    const fullHtml = await buildBulkInvoiceHtml(orders, settings, {
      includeImages: false,
      pageStyle: 'page-break-after: always; break-after: page;'
    });

    res.setHeader('Content-Type', 'text/html');
    res.send(fullHtml);
  } catch (err) {
    console.error('Bulk HTML Generation Error:', err);
    res.status(500).send('Failed to generate bulk HTML: ' + err.message);
  }
});

// GET /api/orders/:orderId/download-image — Download invoice as image using SnapRender
router.get('/:orderId/download-image', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne(buildOrderLookupQuery(req.params.orderId));
    if (!order) return res.status(404).send('Order not found');

    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    const settings = globalSettings ? globalSettings.value : {};

    const fullHtml = await buildSingleInvoiceImageHtml(order, settings);
    const imageBuffer = await renderSingleInvoiceImageViaSnapRender(fullHtml);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename=invoice-${order.orderId}.png`);
    res.send(imageBuffer);
  } catch (err) {
    console.error('Image Generation Error:', err);
    res.status(500).send('Failed to generate image invoice: ' + err.message);
  }
});

// Alias for compatibility
router.get('/:orderId/download-pdf', adminAuth, async (req, res) => {
  res.redirect(`/api/orders/${req.params.orderId}/download-image`);
});

// GET /api/orders/:orderId/invoice — Raw HTML for preview (Native Print)
router.get('/:orderId/invoice', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne(buildOrderLookupQuery(req.params.orderId));
    if (!order) return res.status(404).send('Order not found');

    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    const settings = globalSettings ? globalSettings.value : {};

    const html = await buildSingleInvoicePreviewHtml(order, settings);
    res.send(html);
  } catch (err) {
    res.status(500).send('Failed to generate invoice');
  }
});

// ── Admin — List & Batch Operations ─────────────────────

// GET /api/orders/export — fetch all orders for a selected month (YYYY-MM) for Excel export
router.get('/export', adminAuth, async (req, res) => {
  try {
    const { month, dateField, includeArchived, includeCancelled } = req.query;
    const { query, field } = buildMonthlyOrdersQuery({
      month,
      dateField,
      includeArchived: includeArchived !== 'false',
      includeCancelled: includeCancelled !== 'false'
    });

    const orders = await Order.find(query).sort({ [field]: 1 }).lean();
    res.json({
      month,
      dateField: field,
      count: orders.length,
      orders
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('Export orders error:', err);
    res.status(500).json({ error: 'Failed to export orders' });
  }
});

// GET /api/orders — list all
router.get('/', adminAuth, async (req, res) => {
  try {
    const { archived, page, limit, status, search } = req.query;
    const query = buildOrderListQuery({ archived, status, search });

    if (page && limit) {
      const pageNum = parseInt(page) || 1;
      const limitNum = parseInt(limit) || 50;
      const skip = (pageNum - 1) * limitNum;

      const [orders, totalCount] = await Promise.all([
        Order.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limitNum)
          .lean(),
        Order.countDocuments(query)
      ]);
      const totalPages = Math.ceil(totalCount / limitNum);

      res.json({
        orders,
        totalPages,
        totalCount,
        currentPage: pageNum
      });
    } else {
      const orders = await Order.find(query).sort({ createdAt: -1 }).lean();
      res.json(orders);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// POST /api/orders/archive/batch — archive multiple orders
router.post('/archive/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });
    await Order.updateMany({ orderId: { $in: orderIds } }, { $set: { archived: true } });
    res.json({ message: 'Orders archived' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to archive orders' });
  }
});

// POST /api/orders/unarchive/batch — unarchive multiple orders
router.post('/unarchive/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });
    await Order.updateMany({ orderId: { $in: orderIds } }, { $set: { archived: false } });
    res.json({ message: 'Orders unarchived' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to unarchive orders' });
  }
});

// POST /api/orders/activate/batch — activate multiple orders
router.post('/activate/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });

    for (const id of orderIds) {
      const order = await Order.findOne({ orderId: id });
      if (order && order.status === 'cancelled') {
        for (const item of order.items) {
          await adjustStock(item.productId, item.selectedOptions, -item.quantity);
        }
      }
    }

    await Order.updateMany({ orderId: { $in: orderIds }, status: 'cancelled' }, { $set: { status: 'pending' } });

    res.json({ message: 'Orders activated successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to activate orders' });
  }
});

// POST /api/orders/cancel/batch — cancel multiple orders
router.post('/cancel/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });

    const newlyCancelledIds = [];
    for (const id of orderIds) {
      const order = await Order.findOne({ orderId: id });
      if (order && order.status !== 'cancelled') {
        for (const item of order.items) {
          await adjustStock(item.productId, item.selectedOptions, item.quantity);
        }
        newlyCancelledIds.push(id);
      }
    }

    await Order.updateMany({ orderId: { $in: orderIds } }, { $set: { status: 'cancelled' } });

    res.json({ message: 'Orders cancelled successfully' });

    if (newlyCancelledIds.length > 0) {
      (async () => {
        for (const id of newlyCancelledIds) {
          try {
            const order = await Order.findOne({ orderId: id });
            if (order) {
              await sendWebhook('order.cancelled', order.toObject());
            }
          } catch (whErr) {
            console.error(`[Webhook] Cancel background fail for ${id}:`, whErr.message);
          }
        }
      })();
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to cancel orders' });
  }
});

// POST /api/orders/delete/batch — delete multiple orders
router.post('/delete/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });

    for (const id of orderIds) {
      const order = await Order.findOne({ orderId: id });
      if (order && order.status !== 'cancelled') {
        for (const item of order.items) {
          await adjustStock(item.productId, item.selectedOptions, item.quantity);
        }
      }
    }

    await Order.deleteMany({ orderId: { $in: orderIds } });

    res.json({ message: 'Orders deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete orders' });
  }
});

// POST /api/orders/:orderId/cancel — cancel single order
router.post('/:orderId/cancel', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (order.status !== 'cancelled') {
      for (const item of order.items) {
        await adjustStock(item.productId, item.selectedOptions, item.quantity);
      }
      order.status = 'cancelled';
      await order.save();
      res.json({ message: 'Order cancelled', order });

      (async () => {
        try {
          await sendWebhook('order.cancelled', order.toObject());
        } catch (whErr) {
          console.error('[Webhook] Cancel background fail:', whErr.message);
        }
      })();
    } else {
      res.json({ message: 'Order already cancelled', order });
    }
  } catch (err) {
    res.status(500).json({ error: 'Failed to cancel order' });
  }
});

// POST /api/orders/ship/batch — mark multiple orders as shipped
router.post('/ship/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });

    await Order.updateMany({ orderId: { $in: orderIds }, status: { $ne: 'cancelled' } }, { $set: { status: 'shipped' } });
    res.json({ message: 'Orders marked as shipped' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to mark orders as shipped' });
  }
});

// POST /api/orders/unship/batch — unmark multiple orders as shipped
router.post('/unship/batch', adminAuth, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!Array.isArray(orderIds)) return res.status(400).json({ error: 'orderIds must be an array' });

    await Order.updateMany({ orderId: { $in: orderIds }, status: 'shipped' }, { $set: { status: 'ready' } });
    res.json({ message: 'Orders unshipped' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to unship orders' });
  }
});

// POST /api/orders/:orderId/tracking-link — generate/return secure short tracking link (admin)
router.post('/:orderId/tracking-link', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne(buildOrderLookupQuery(req.params.orderId));
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' }).lean();
    const settings = globalSettings ? globalSettings.value : {};
    const result = await ensureOrderTrackingLink(order, settings);
    res.json(result);
  } catch (err) {
    console.error('Generate tracking link error:', err);
    res.status(500).json({ error: 'Failed to generate tracking link' });
  }
});

// GET /api/orders/:orderId/promotion — applied promotion display info
router.get('/:orderId/promotion', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne(buildOrderLookupQuery(req.params.orderId));
    if (!order) return res.status(404).json({ error: 'Order not found' });

    let rewardText = '';
    let promotion = null;
    let rewardParts = [];
    if (order.appliedPromotionId || order.appliedPromotionName) {
      if (order.appliedPromotionId) {
        promotion = await Promotion.findById(order.appliedPromotionId).lean();
      }
      if (!promotion && order.appliedPromotionName) {
        promotion = await Promotion.findOne({ name: order.appliedPromotionName }).lean();
      }
      if (promotion) {
        if (promotion.discountType === 'PERCENTAGE') rewardParts.push(`خصم ${promotion.discountValue}%`);
        if (promotion.discountType === 'FIXED') rewardParts.push(`خصم ${promotion.discountValue} ج`);
        if (promotion.isFreeShipping) rewardParts.push('شحن مجاني');
        if (promotion.isFreeGift) rewardParts.push('هدية مجانية');
        rewardText = rewardParts.filter(Boolean).join(' و ');
      }
    }

    if (!rewardText) {
      rewardText = order.appliedPromotionRewardText || (Array.isArray(order.appliedPromotionRewards) ? order.appliedPromotionRewards.filter(Boolean).join(' و ') : '');
    }
    const promotionLine = [order.appliedPromotionName, rewardText].filter(Boolean).join(' : ');

    const finalRewards = (Array.isArray(order.appliedPromotionRewards) && order.appliedPromotionRewards.length > 0)
      ? order.appliedPromotionRewards
      : rewardParts;

    res.json({
      appliedPromotionId: order.appliedPromotionId,
      appliedPromotionName: order.appliedPromotionName,
      rewardText,
      appliedPromotionRewards: finalRewards || [],
      promotion,
      promotionLine
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order promotion info' });
  }
});

// GET /api/orders/:orderId — single order (GREEDY ROUTE - MUST BE AT BOTTOM)
router.get('/:orderId', adminAuth, async (req, res) => {
  try {
    const order = await Order.findOne(buildOrderLookupQuery(req.params.orderId));
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// PUT /api/orders/:orderId — edit order details
router.put('/:orderId', adminAuth, async (req, res) => {
  try {
    const query = buildOrderLookupQuery(req.params.orderId);
    const updates = req.body;

    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    // 1. Concurrency Check (Optimistic Locking)
    if (updates.updatedAt) {
      const incomingTime = new Date(updates.updatedAt).getTime();
      const existingTime = new Date(order.updatedAt).getTime();
      if (existingTime - incomingTime > 1000) {
        return res.status(409).json({
          error: 'conflict',
          message: 'تم تعديل هذا الطلب بالفعل بواسطة مستخدم آخر. يرجى تحديث الصفحة للحصول على أحدث البيانات.'
        });
      }
    }

    // Handle stock adjustment only for actual difference between old and new items if order is not cancelled
    if (updates.items && order.status !== 'cancelled') {
      await reconcileOrderItemStockDiff(order.items, updates.items);
    }

    // Recalculate totals if items, shipping, or discount changed
    const items = updates.items || order.items;
    let shippingFee = (updates.shippingFee !== undefined) ? updates.shippingFee : order.shippingFee;
    let discount = (updates.discount !== undefined) ? updates.discount : order.discount;

    let appliedPromotionId = (updates.appliedPromotionId !== undefined) ? updates.appliedPromotionId : (order.appliedPromotionId || null);
    let appliedPromotionName = (updates.appliedPromotionName !== undefined) ? updates.appliedPromotionName : (order.appliedPromotionName || null);
    let appliedPromotionRewards = (updates.appliedPromotionRewards !== undefined) ? updates.appliedPromotionRewards : (order.appliedPromotionRewards || []);
    let appliedPromotionRewardText = (updates.appliedPromotionRewardText !== undefined) ? updates.appliedPromotionRewardText : (order.appliedPromotionRewardText || '');

    let isCustomDiscount;
    if (updates.isCustomDiscount !== undefined) {
      isCustomDiscount = Boolean(updates.isCustomDiscount);
    } else if (updates.discount !== undefined && updates.discount !== order.discount) {
      isCustomDiscount = true;
    } else {
      isCustomDiscount = Boolean(order.isCustomDiscount);
    }

    const isCustomShipping = updates.isCustomShipping !== undefined ? Boolean(updates.isCustomShipping) : Boolean(order.isCustomShipping);

    if (updates.items) {
      try {
        const promoResult = await evaluateCartPromotions(items);

        if (promoResult.appliedPromotion) {
          appliedPromotionId = promoResult.appliedPromotion._id || null;
          appliedPromotionName = promoResult.appliedPromotion.name;
          appliedPromotionRewards = promoResult.rewardTexts || [];
          appliedPromotionRewardText = promoResult.rewardText || (promoResult.rewardTexts ? promoResult.rewardTexts.join(' و ') : '');

          if (!isCustomDiscount) {
            discount = promoResult.totalDiscount || 0;
          }

          if (promoResult.freeShipping) {
            if (!isCustomShipping) {
              shippingFee = 0;
            }
          } else {
            if (order.appliedPromotionName && order.shippingFee === 0 && !isCustomShipping && (updates.shippingFee === undefined || updates.shippingFee === 0)) {
              const resolved = await resolveShippingFeeAndCarrier(updates.customer || order.customer, updates.carrier || order.carrier, undefined);
              shippingFee = resolved.shippingFee;
            }
          }
        } else {
          if (!isCustomDiscount) {
            appliedPromotionId = null;
            appliedPromotionName = null;
            appliedPromotionRewards = [];
            appliedPromotionRewardText = '';
            discount = 0;
          }
          if (order.appliedPromotionName && order.shippingFee === 0 && !isCustomShipping && (updates.shippingFee === undefined || updates.shippingFee === 0)) {
            const resolved = await resolveShippingFeeAndCarrier(updates.customer || order.customer, updates.carrier || order.carrier, undefined);
            shippingFee = resolved.shippingFee;
          }
        }
      } catch (promoErr) {
        console.error('Error evaluating promotions on update:', promoErr);
      }
    } else {
      if (isCustomDiscount && !appliedPromotionName) {
        appliedPromotionId = null;
        appliedPromotionName = null;
      }
    }

    updates.isCustomDiscount = isCustomDiscount;
    updates.isCustomShipping = isCustomShipping;
    updates.appliedPromotionId = appliedPromotionId;
    updates.appliedPromotionName = appliedPromotionName;
    updates.appliedPromotionRewards = appliedPromotionRewards;
    updates.appliedPromotionRewardText = appliedPromotionRewardText;
    updates.discount = discount;
    updates.shippingFee = shippingFee;

    const { subtotal, totalPrice } = calcTotals(items, shippingFee, discount);
    updates.subtotal = subtotal;
    updates.totalPrice = totalPrice;

    const newPaidAmount = updates.paidAmount !== undefined ? updates.paidAmount : order.paidAmount;
    updates.paid = (Number(newPaidAmount) >= totalPrice);

    if (!order.paidAt && (Number(newPaidAmount) > 0 || updates.paid)) {
      updates.paidAt = new Date();
    }

    const updatedOrder = await Order.findOneAndUpdate(query, { $set: updates }, { returnDocument: 'after', runValidators: true });
    res.json(updatedOrder);

    // Trigger Webhooks (WhatsApp, etc.) - Background
    if (updatedOrder) {
      (async () => {
        try {
          const event = resolveNewOrderWebhookEvent(updatedOrder);
          const isNewlyPaid = !order.paid && updatedOrder.paid;
          const isNewlyCancelled = order.status !== 'cancelled' && updatedOrder.status === 'cancelled';

          if (updates.forcePaymentWebhook) {
            await sendWebhook(event, updatedOrder.toObject());
          } else {
            if (!updates.skipWebhook) {
              await sendWebhook('order.updated', updatedOrder.toObject(), { webhookOnly: true });
            }

            if (isNewlyCancelled && !updates.skipWebhook) {
              await sendWebhook('order.cancelled', updatedOrder.toObject());
            } else if (isNewlyPaid) {
              await sendWebhook('order.paid', updatedOrder.toObject());
            }
          }
        } catch (whErr) {
          console.error('[Webhook] Background trigger failed:', whErr.message);
        }
      })();
    }
  } catch (err) {
    console.error('Order update error:', err);
    res.status(500).json({ error: 'Failed to update order' });
  }
});

// DELETE /api/orders/:orderId — delete order
router.delete('/:orderId', adminAuth, async (req, res) => {
  try {
    const query = buildOrderLookupQuery(req.params.orderId);
    const order = await Order.findOne(query);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (order.status !== 'cancelled') {
      for (const item of order.items) {
        await adjustStock(item.productId, item.selectedOptions, item.quantity);
      }
    }

    await Order.deleteOne(query);
    res.json({ message: 'Order deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete order' });
  }
});

module.exports = router;
