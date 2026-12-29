/**
 * Public Order Tracking page controller.
 * Reads token from /track/<token> or /track?t=<token> and displays read-only order status & details.
 */
(function () {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const existing = document.querySelector('.toast-msg');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  function formatDateAr(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  function extractToken() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0].toLowerCase() === 'track') {
      return decodeURIComponent(parts[1]);
    }
    const params = new URLSearchParams(window.location.search);
    return (params.get('t') || params.get('token') || '').trim();
  }

  function getStatusMeta(order) {
    if (order.status === 'cancelled') return { text: 'تم إلغاء الطلب', cls: 'cancelled' };
    if (order.status === 'shipped') return { text: 'تم الشحن', cls: 'shipped' };
    if (order.status === 'ready') return { text: 'جاري الشحن', cls: 'ready' };
    if (order.paid || Number(order.paidAmount) > 0) return { text: 'جاري التجهيز', cls: 'paid' };
    return { text: 'في انتظار تأكيد الدفع', cls: 'pending' };
  }

  function renderOrder(order) {
    const displayOrderId = String(order.orderId || '').replace(/^Order-/i, '') || '—';
    document.getElementById('tr-order-id').textContent = displayOrderId;
    const createdStr = formatDateAr(order.createdAt);
    document.getElementById('tr-order-date').textContent = createdStr ? `تاريخ الطلب: ${createdStr}` : '';

    const meta = getStatusMeta(order);
    const pill = document.getElementById('tr-status-pill');
    pill.textContent = meta.text;
    pill.className = `status-pill ${meta.cls}`;

    // Timeline stepper
    const steps = Array.isArray(order.timeline) ? order.timeline : [];
    const activeIdx = steps.findIndex(s => s.active);
    let lastDoneIdx = -1;
    steps.forEach((s, i) => { if (s.done) lastDoneIdx = i; });
    const reachedIdx = Math.max(activeIdx, lastDoneIdx);
    const stepperEl = document.getElementById('tr-stepper');
    stepperEl.innerHTML = steps.map((step, idx) => {
      const cls = ['step'];
      if (step.done) cls.push('done');
      if (step.active) cls.push('active');
      if (step.cancelled) cls.push('cancelled');
      if (steps[idx + 1] && steps[idx + 1].cancelled) cls.push('line-cancelled');
      else if (idx < reachedIdx) cls.push('line-done');
      const icon = step.cancelled
        ? '✕'
        : (step.done ? '✓' : String(idx + 1));
      const dt = step.date ? formatDateAr(step.date) : '';
      return `
        <div class="${cls.join(' ')}">
          <div class="step-circle">${icon}</div>
          <div class="step-label">${esc(step.label)}</div>
          ${dt ? `<div class="step-date">${esc(dt)}</div>` : ''}
        </div>
      `;
    }).join('');

    const shippedNoteEl = document.getElementById('tr-shipped-note');
    if (shippedNoteEl) {
      shippedNoteEl.style.display = order.status === 'shipped' ? 'block' : 'none';
    }
    const deliveryGuideEl = document.getElementById('tr-delivery-guide');
    if (deliveryGuideEl) {
      deliveryGuideEl.style.display = order.status === 'shipped' ? 'block' : 'none';
    }

    // Items
    const items = Array.isArray(order.items) ? order.items : [];
    const itemsEl = document.getElementById('tr-items');
    itemsEl.innerHTML = items.map(item => {
      const isFree = item.isFreeGift || Number(item.finalPrice) === 0;
      const qty = Number(item.quantity) || 1;
      const opts = (item.selectedOptions || [])
        .map(o => o.label)
        .filter(Boolean)
        .join(' • ');
      const thumb = item.imageUrl
        ? `<img src="${esc(api.optimizeImageUrl(item.imageUrl, 150))}" alt="${esc(item.name)}" loading="lazy">`
        : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
      return `
        <div class="item-row">
          <div class="item-thumb">${thumb}</div>
          <div class="item-info">
            <div class="item-name">${esc(item.name)}${isFree ? '<span class="free-badge">هدية مجانية</span>' : ''}</div>
            <div class="item-meta">${qty} × ${isFree ? 'مجاناً' : esc(formatPrice((Number(item.finalPrice) || 0) / qty))}</div>
            ${opts ? `<div class="item-meta">${esc(opts)}</div>` : ''}
          </div>
          <div class="item-price">${isFree ? '0 ج.م' : esc(formatPrice(item.finalPrice))}</div>
        </div>
      `;
    }).join('');

    // Payment Summary
    const summaryRows = [
      `<div class="sum-row"><span>المجموع الفرعي</span><strong>${esc(formatPrice(order.subtotal || 0))}</strong></div>`
    ];
    if (Number(order.discount) > 0) {
      const promoLabel = order.appliedPromotionName ? ` (${esc(order.appliedPromotionName)})` : '';
      summaryRows.push(`<div class="sum-row" style="color:#16a34a;"><span>الخصم${promoLabel}</span><strong>-${esc(formatPrice(order.discount))}</strong></div>`);
    }
    summaryRows.push(`<div class="sum-row"><span>مصاريف الشحن</span><strong>${Number(order.shippingFee) === 0 ? 'مجاني' : esc(formatPrice(order.shippingFee || 0))}</strong></div>`);
    summaryRows.push(`<div class="sum-row total"><span>الإجمالي</span><span>${esc(formatPrice(order.totalPrice || 0))}</span></div>`);
    if (Number(order.paidAmount) > 0) {
      summaryRows.push(`<div class="sum-row paid"><span>تم الدفع</span><span>${esc(formatPrice(order.paidAmount))}</span></div>`);
    }
    if (order.status !== 'cancelled') {
      if (Number(order.remainingAmount) > 0) {
        const feeNote = Number(order.codFee) > 0
          ? `<div class="cod-note">شامل رسوم تحصيل ${esc(formatPrice(order.codFee))}</div>`
          : '';
        summaryRows.push(`<div class="sum-row cod"><div class="cod-main"><span>المتبقي عند الاستلام</span><span class="cod-amount">${esc(formatPrice(order.displayRemaining))}</span></div>${feeNote}</div>`);
      } else {
        summaryRows.push(`<div class="sum-row paid"><span>حالة الدفع</span><span>مدفوع بالكامل</span></div>`);
      }
    }
    document.getElementById('tr-summary').innerHTML = summaryRows.join('');

    // Shipping Info
    const c = order.customer || {};
    const custParts = [
      `<div><span class="info-label">الاسم</span><span class="info-value">${esc(c.name || '—')}</span></div>`,
      `<div><span class="info-label">رقم الهاتف</span><span class="info-value" style="direction:ltr;display:inline-block;">${esc(c.phoneMasked || '—')}</span></div>`,
      `<div><span class="info-label">المحافظة</span><span class="info-value">${esc(c.government || '—')}</span></div>`
    ];
    if (c.zone) {
      custParts.push(`<div><span class="info-label">المنطقة</span><span class="info-value">${esc(c.zone)}</span></div>`);
    }
    custParts.push(`<div class="info-full"><span class="info-label">العنوان</span><span class="info-value">${esc(c.address || '—')}</span></div>`);
    document.getElementById('tr-customer').innerHTML = custParts.join('');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('track-loading');
    const errorEl = document.getElementById('track-error');
    const contentEl = document.getElementById('track-content');
    const token = extractToken();

    if (!token) {
      loadingEl.style.display = 'none';
      errorEl.style.display = 'block';
      return;
    }

    try {
      const [order, settings] = await Promise.all([
        api.getOrderTracking(token),
        api.getSetting('sundura_global_settings').catch(() => null)
      ]);

      if (!order || !order.orderId) {
        loadingEl.style.display = 'none';
        errorEl.style.display = 'block';
        return;
      }

      renderOrder(order);
      loadingEl.style.display = 'none';
      contentEl.style.display = 'block';

      const copyBtn = document.getElementById('tr-copy-btn');
      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          navigator.clipboard.writeText(window.location.href).then(() => {
            showToast('تم نسخ رابط التتبع بنجاح');
          }).catch(() => {
            showToast('تعذر نسخ الرابط، انسخه من شريط العنوان');
          });
        });
      }

      const waBtn = document.getElementById('tr-wa-btn');
      if (waBtn && settings && settings.socialWa) {
        let waNumber = String(settings.socialWa).replace(/\D/g, '');
        if (waNumber.startsWith('01')) waNumber = '2' + waNumber;
        if (waNumber) {
          const displayId = String(order.orderId || '').replace(/^Order-/i, '');
          const msg = `مرحباً، أستفسر عن طلبي رقم: ${displayId}`;
          waBtn.href = `https://wa.me/${waNumber}?text=${encodeURIComponent(msg)}`;
          waBtn.style.display = 'inline-flex';

          // Auto-open WhatsApp once after payment submission while keeping /track/<token> in history
          const urlParams = new URLSearchParams(window.location.search);
          if (urlParams.get('autoWa') === '1') {
            const pendingKey = 'waMessage_' + order.orderId;
            const pendingMsg = sessionStorage.getItem(pendingKey);
            sessionStorage.removeItem(pendingKey);
            window.history.replaceState({}, '', window.location.pathname);
            if (pendingMsg) {
              const autoWaUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(pendingMsg)}`;
              setTimeout(() => {
                window.location.href = autoWaUrl;
              }, 300);
            }
          }
        }
      }
    } catch (err) {
      console.error('Tracking load error:', err);
      loadingEl.style.display = 'none';
      errorEl.style.display = 'block';
    }
  });
})();
