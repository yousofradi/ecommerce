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
    if (order.status === 'cancelled') {
      return {
        text: 'تم إلغاء الطلب',
        cls: 'cancelled',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>'
      };
    }
    if (order.status === 'shipped') {
      return {
        text: 'تم الشحن',
        cls: 'shipped',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>'
      };
    }
    if (order.status === 'ready') {
      return {
        text: 'جاري الشحن',
        cls: 'ready',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>'
      };
    }
    if (order.paid || Number(order.paidAmount) > 0) {
      return {
        text: 'جاري التجهيز',
        cls: 'paid',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 12 20 22 4 22 4 12"></polyline><rect x="2" y="7" width="20" height="5"></rect><line x1="12" y1="22" x2="12" y2="7"></line></svg>'
      };
    }
    return {
      text: 'في انتظار تأكيد الدفع',
      cls: 'pending',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>'
    };
  }

  function renderOrder(order) {
    const displayOrderId = String(order.orderId || '').replace(/^Order-/i, '') || '—';
    document.getElementById('tr-order-id').textContent = displayOrderId;
    const createdStr = formatDateAr(order.createdAt);
    document.getElementById('tr-order-date').textContent = createdStr ? `تاريخ الطلب: ${createdStr}` : '';

    const meta = getStatusMeta(order);
    const pill = document.getElementById('tr-status-pill');
    pill.innerHTML = `${meta.icon}<span>${esc(meta.text)}</span>`;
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

    const deliveryGuideEl = document.getElementById('tr-delivery-guide');
    if (deliveryGuideEl) {
      const heartSvg = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>';
      const inlineHeart = '<svg class="inline-heart" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>';
      const sparkleSvg = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"></path></svg>';
      const pkgSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 9.4 7.55 4.24"></path><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.29 7 12 12 20.71 7"></polyline><line x1="12" y1="22" x2="12" y2="12"></line></svg>';

      if (order.status === 'shipped') {
        deliveryGuideEl.className = 'shipped-hero';
        deliveryGuideEl.innerHTML = `
          <div class="shipped-hero-icon" aria-hidden="true">
            <div class="shipped-road"></div>
            <div class="shipped-truck-wrap">
              <svg class="truck-heart-puff" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
              <div class="truck-speed"><span></span><span></span><span></span></div>
              <svg class="shipped-truck-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13" rx="1.5" fill="#fff"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" fill="#fce7f3"></polygon><circle cx="5.5" cy="18.5" r="2.5" fill="#fff"></circle><circle cx="18.5" cy="18.5" r="2.5" fill="#fff"></circle></svg>
            </div>
          </div>
          <h2 class="shipped-hero-title">طلبك اتشحن خلاص وبقى في طريقه ليكي!${inlineHeart}</h2>
          <div class="shipped-eta-pill">${pkgSvg}<span>مدة التوصيل خلال 5 أيام من تاريخ الشحن</span></div>
          <div class="shipped-review-box">
            <div class="shipped-review-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
            </div>
            <div>مستنيين رأيك وصورة حلوة للطلب من تصويرك و <bdi>Review</bdi> عن تجربتك من سندورة بعد الاستلام.</div>
          </div>
          <div class="shipped-divider"></div>
          <div class="shipped-thanks"><span>شكرًا لاختيارك سندورة نتمنى الطلب يعجبك</span>${heartSvg}</div>
        `;
      } else if (order.status === 'ready') {
        deliveryGuideEl.className = 'shipped-hero theme-ready';
        deliveryGuideEl.innerHTML = `
          <div class="hero-stage" aria-hidden="true">
            <div class="ready-scene">
              <div class="ready-parcel">${pkgSvg}</div>
              <div class="ready-arrows">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
              </div>
            </div>
          </div>
          <h2 class="shipped-hero-title">طلبك جاهز ومستني شركة الشحن!${inlineHeart}</h2>
          <div class="shipped-divider"></div>
          <div class="shipped-thanks"><span>شكرًا لصبرك وثقتك في سندورة</span>${heartSvg}</div>
        `;
      } else if (order.status === 'cancelled') {
        deliveryGuideEl.className = 'shipped-hero theme-cancelled';
        deliveryGuideEl.innerHTML = `
          <div class="hero-stage" aria-hidden="true">
            <div class="cancel-orb">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
            </div>
          </div>
          <h2 class="shipped-hero-title">تم إلغاء الطلب</h2>
          <p class="hero-sub hero-sub-xl">لو الإلغاء تم بالخطأ أو عندك أي استفسار تواصلي معانا على واتساب وهنساعدك فورًا.</p>
        `;
      } else if (order.paid || Number(order.paidAmount) > 0) {
        deliveryGuideEl.className = 'shipped-hero theme-preparing';
        deliveryGuideEl.innerHTML = `
          <div class="hero-stage hero-stage-pack" aria-hidden="true">
            <span class="pack-sparkle sp1">${heartSvg}</span>
            <span class="pack-sparkle sp2">${sparkleSvg}</span>
            <img class="pack-sticker" src="/assets/packing-girl.webp" alt="" width="91" height="102" decoding="async">
          </div>
          <h2 class="shipped-hero-title">بنجهزلك طلبك بكل حب دلوقتي!${inlineHeart}</h2>
          <p class="hero-sub">كل قطعة بتتراجع وتتغلف بعناية عشان توصلك بأحلى شكل.</p>
          <div class="shipped-divider"></div>
          <div class="shipped-thanks"><span>شكرًا لاختيارك سندورة</span>${heartSvg}</div>
        `;
      } else {
        const hasScreenshot = typeof order.hasTransferScreenshot === 'boolean'
          ? order.hasTransferScreenshot
          : (order.orderId && sessionStorage.getItem('hasScreenshot_' + order.orderId) === '1');
        const pendingSubText = hasScreenshot
          ? 'وصلنا اسكرين التحويل فريق سندورة هيراجعه ويأكدلك الطلب ونبدأ بتجهيزه فورًا.'
          : 'لو حولتي المبلغ فريق سندورة هيراجعه ويأكدلك الطلب ونبدأ بتجهيزه فورًا.';
        const pendingSubCls = hasScreenshot ? 'hero-sub hero-sub-xl' : 'hero-sub hero-sub-long';
        deliveryGuideEl.className = 'shipped-hero theme-pending';
        deliveryGuideEl.innerHTML = `
          <div class="hero-stage" aria-hidden="true">
            <div class="hero-sparkle s1">${sparkleSvg}</div>
            <div class="hero-sparkle s2">${heartSvg}</div>
            <div class="hero-sparkle s3">${sparkleSvg}</div>
            <div class="clock-orb">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            </div>
          </div>
          <h2 class="shipped-hero-title">استلمنا طلبك وهنراجعه حالاً!${inlineHeart}</h2>
          <p class="${pendingSubCls}">${pendingSubText}</p>
          <div class="shipped-divider"></div>
          <div class="shipped-thanks"><span>شكرًا لثقتك في سندورة</span>${heartSvg}</div>
        `;
      }
      deliveryGuideEl.style.display = 'block';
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
