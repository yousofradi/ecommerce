const Cart = {
  KEY: 'ecommerce_cart',
};
window.Cart = Cart;

Object.assign(Cart, {

  _load() {
    try { return JSON.parse(localStorage.getItem(this.KEY)) || []; }
    catch { return []; }
  },
  _save(items) { localStorage.setItem(this.KEY, JSON.stringify(items)); this._updateBadge(); },

  getItems() { return this._load(); },

  addItem(product, selectedOptions = []) {
    const items = this._load();
    selectedOptions = selectedOptions || [];
    const key = product._id + '_' + selectedOptions.map(o => `${o.groupName}:${o.label}`).sort().join('|');
    const existing = items.find(i => i.key === key);
    if (existing) {
      existing.quantity++;
      // Update price to latest resolved price in case it changed
      const latestBase = product.basePrice || 0;
      const latestSale = (product.salePrice !== null && product.salePrice !== undefined) ? product.salePrice : null;
      existing.unitPrice = (latestSale !== null && latestSale < latestBase) ? latestSale : latestBase;
      existing.basePrice = latestBase;
      existing.salePrice = latestSale;
    } else {
      const finalBasePrice = product.basePrice || 0;
      const finalSalePrice = (product.salePrice !== null && product.salePrice !== undefined) ? product.salePrice : null;

      const finalUnitPrice = (finalSalePrice !== null && finalSalePrice < finalBasePrice) ? finalSalePrice : finalBasePrice;

      let finalImageUrl = '';
      if (product.variants && product.variants.length > 0 && selectedOptions && selectedOptions.length > 0) {
        const matchingVariant = product.variants.find(v => {
          if (!v.combination) return false;
          return selectedOptions.every(opt => v.combination[opt.groupName] === opt.label);
        });
        if (matchingVariant && matchingVariant.imageUrl) {
          finalImageUrl = matchingVariant.imageUrl;
        }
      }
      if (!finalImageUrl) {
        finalImageUrl = (product.images && product.images.length > 0) ? product.images[0] : (product.imageUrl || '');
      }

      items.push({
        key,
        productId: product._id,
        name: product.name,
        imageUrl: finalImageUrl,
        basePrice: finalBasePrice,
        salePrice: finalSalePrice,
        selectedOptions,
        unitPrice: finalUnitPrice,
        quantity: 1,
        availableQuantity: (product.quantity !== null && product.quantity !== undefined) ? product.quantity : null,
        variants: product.variants || []
      });

    }
    this._save(items);
  },

  updateQty(key, qty) {
    if (qty <= 0) return; // Must use delete button to remove
    const items = this._load();
    const item = items.find(i => i.key === key);
    if (item) {
      item.quantity = qty;
    }
    this._save(items);
  },

  removeItem(key) {
    const items = this._load().filter(i => i.key !== key);
    this._save(items);
  },

  clear() { localStorage.removeItem(this.KEY); this._updateBadge(); },

  getTotal() {
    return this._load().reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  },

  getCount() {
    return this._load().reduce((sum, i) => sum + i.quantity, 0);
  },

  _updateBadge() {
    const badge = document.getElementById('cart-count');
    if (badge) {
      const count = this.getCount();
      badge.textContent = count;
      badge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
  },

  init() { this._updateBadge(); }
});

document.addEventListener('DOMContentLoaded', () => {
  Cart.init();

  // Create slide cart HTML dynamically if it doesn't exist on the page (but only on storefront, not admin)
  if (!document.querySelector('.admin-layout') && !document.getElementById('slide-cart-overlay')) {
    const overlay = document.createElement('div');
    overlay.className = 'slide-cart-overlay';
    overlay.id = 'slide-cart-overlay';
    overlay.onclick = (e) => { if (e.target === overlay) Cart.closeCart(); };

    const cartEl = document.createElement('div');
    cartEl.className = 'slide-cart';
    cartEl.id = 'slide-cart';

    cartEl.innerHTML = `
      <div class="slide-cart-header">
        <button class="slide-cart-back" aria-label="Close Cart" onclick="Cart.closeCart()">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
        <div style="display:flex;align-items:center;gap:8px;">
          <h3 style="margin:0; font-size:1.15rem; font-weight:700">السلة</h3>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
        </div>
      </div>
      <div class="slide-cart-body" id="slide-cart-body"></div>
      <div class="slide-cart-footer">
        <div class="slide-cart-subtotal">
          <span class="slide-cart-subtotal-label">مجموع جزئي:</span>
          <span id="slide-cart-total" class="slide-cart-subtotal-value">0 ج.م</span>
        </div>
        <a href="/checkout" class="btn btn-primary btn-block slide-cart-checkout-btn">للتأكيد ←</a>
        <a href="/cart" class="btn btn-secondary btn-block slide-cart-view-btn">عرض محتويات السلة</a>
      </div>
    `;

    document.body.appendChild(overlay);
    document.body.appendChild(cartEl);

    // Make the cart badge open the slide cart instead of navigating to cart.html
    const cartBadge = document.querySelector('.cart-badge');
    if (cartBadge) {
      cartBadge.removeAttribute('href');
      cartBadge.style.cursor = 'pointer';
      cartBadge.addEventListener('click', (e) => {
        e.preventDefault();
        Cart.openCart();
      });
    }
  }
});

Cart.openCart = function () {
  const overlay = document.getElementById('slide-cart-overlay');
  const cart = document.getElementById('slide-cart');
  if (overlay && cart) {
    this.renderSlideCart();
    overlay.classList.add('open');
    cart.classList.add('open');
    document.body.style.overflow = 'hidden'; // Prevent background scrolling
  } else {
    // Fallback if not injected
    window.location.href = 'cart';
  }
};

Cart.closeCart = function () {
  const overlay = document.getElementById('slide-cart-overlay');
  const cart = document.getElementById('slide-cart');
  if (overlay && cart) {
    overlay.classList.remove('open');
    cart.classList.remove('open');
    document.body.style.overflow = '';
  }
};

Cart.renderSlideCart = function (skipEvaluate = false) {
  const items = this.getItems();
  const body = document.getElementById('slide-cart-body');
  const totalEl = document.getElementById('slide-cart-total');

  if (totalEl) totalEl.textContent = formatPrice(this.getTotal());

  function getAvailable(item) {
    if (item.selectedOptions && item.selectedOptions.length > 0 && item.variants && item.variants.length > 0) {
      const v = item.variants.find(v => {
        if (!v || !v.combination) return false;
        const combo = v.combination instanceof Map ? Object.fromEntries(v.combination) : (v.combination || {});
        const comboKeys = Object.keys(combo);
        return item.selectedOptions.every(so => {
          const groupNameClean = (so.groupName || '').trim().toLowerCase();
          const labelClean = (so.label || '').trim().toLowerCase();
          const matchKey = comboKeys.find(k => k.trim().toLowerCase() === groupNameClean);
          if (!matchKey) return false;
          return (combo[matchKey] || '').trim().toLowerCase() === labelClean;
        });
      });
      return (v && v.quantity !== null && v.quantity !== undefined && v.quantity !== "") ? Number(v.quantity) : Infinity;
    }
    return (item.availableQuantity !== null && item.availableQuantity !== undefined && item.availableQuantity !== "") ? Number(item.availableQuantity) : Infinity;
  }


  if (items.length === 0) {
    body.innerHTML = `
      <div style="text-align:center; color:var(--text-muted); margin-top:60px; padding:20px;">
        <div style="margin-bottom:16px; opacity:0.6;">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block; margin:0 auto;"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>
        </div>
        <p style="font-weight:600; font-size:1.1rem; color:var(--text-main); margin-bottom:4px;">السلة فارغة</p>
        <p style="font-size:0.9rem;">ابحث عن منتج أعلاه لإضافته</p>
      </div>`;
    return;
  }

  body.innerHTML = items.map(item => {
    const imgSrc = item.imageUrl ? api.optimizeImageUrl(item.imageUrl, 150) : '';
    const opts = item.selectedOptions.map(o => `${o.groupName}: ${o.label}`).join(', ');
    return `
      <div class="sc-item">
        <div class="sc-item-top" style="margin-bottom: 0; align-items: stretch;">
          ${imgSrc ? `<img src="${imgSrc}" class="sc-item-img" alt="${item.name}" width="64" height="64" loading="lazy" decoding="async" onerror="this.style.display='none'">` : '<div class="sc-item-img sc-item-img-placeholder"></div>'}
          
          <div class="sc-item-info" style="display: flex; flex-direction: column; justify-content: space-between;">
            <!-- Top row: Name/Options & Delete button -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
              <div style="flex: 1; min-width: 0; text-align: right;">
                <div class="sc-item-name">${item.name}</div>
                ${opts ? `<div class="sc-item-opts">${opts}</div>` : ''}
              </div>
              <button class="sc-delete-btn" onclick="Cart.removeItem('${item.key}'); Cart.renderSlideCart()" title="حذف" style="margin-top: 0;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            
            <!-- Bottom row: Price & Qty count button -->
            <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 8px;">
              <div class="sc-item-total" style="font-weight: 700; font-size: 14px; color: #111827;">${item.isFreeGift ? 'مجاني' : formatPrice(item.unitPrice * item.quantity)}</div>
              
              <div class="sc-qty-control">
                ${item.isFreeGift ? `
                  <button class="sc-qty-btn" disabled style="opacity:0.35;cursor:not-allowed">+</button>
                  <span class="sc-qty-value">${item.quantity}</span>
                  <button class="sc-qty-btn" disabled style="opacity:0.35;cursor:not-allowed">−</button>
                ` : `
                  <button class="sc-qty-btn" onclick="Cart.updateQty('${item.key}', ${item.quantity + 1}); Cart.renderSlideCart()">+</button>
                  <span class="sc-qty-value">${item.quantity}</span>
                  <button class="sc-qty-btn" onclick="Cart.updateQty('${item.key}', ${item.quantity - 1}); Cart.renderSlideCart()" ${item.quantity <= 1 ? 'disabled style="opacity:0.35;cursor:not-allowed"' : ''}>−</button>
                `}
              </div>
            </div>

            ${(function () {
        const available = getAvailable(item);
        if (available !== Infinity && item.quantity > available) {
          return `<div style="font-size:0.75rem; color:#ef4444; margin-top:4px; font-weight:600; background:#fee2e2; padding:2px 8px; border-radius:4px; display:inline-block; align-self: flex-start;">عذراً، يتوفر ${available} قطعة فقط</div>`;
        }
        return '';
      })()}
          </div>
        </div>
      </div>
    `;
  }).join('');

  const hasInvalidStock = items.some(item => {
    const available = getAvailable(item);
    return available !== Infinity && item.quantity > available;
  });

  const checkoutBtn = document.querySelector('.slide-cart-checkout-btn');
  if (checkoutBtn) {
    if (hasInvalidStock) {
      checkoutBtn.style.pointerEvents = 'none';
      checkoutBtn.style.opacity = '0.5';
      checkoutBtn.title = 'يرجى تعديل الكميات غير المتوفرة';
    } else {
      checkoutBtn.style.pointerEvents = 'auto';
      checkoutBtn.style.opacity = '1';
      checkoutBtn.title = '';
    }
  }

  // Evaluate promotions asynchronously (unless skipped)
  if (!skipEvaluate) {
    Cart.evaluatePromotions();
  }
};

Cart.evaluatePromotions = async function () {
  const items = this.getItems();
  if (items.length === 0) return;

  const totalEl = document.getElementById('slide-cart-total');
  if (totalEl) {
    // Show a loading state briefly
    totalEl.style.opacity = '0.5';
  }

  try {
    const baseUrl = typeof API_BASE !== 'undefined' ? API_BASE : '';
    const res = await fetch(`${baseUrl}/promotions/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cartItems: items })
    });

    if (res.ok) {
      const text = await res.text();
      if (text) {
        const data = JSON.parse(text);
        
        // Sync local stock with the latest backend inventory
        if (data.inventory) {
          let changed = false;
          const currentItems = this.getItems();
          currentItems.forEach(item => {
            const p = data.inventory[item.productId];
            if (p) {
              const isInactive = p.active === false || p.status === 'draft';
              const baseQty = isInactive ? 0 : ((p.quantity !== null && p.quantity !== undefined) ? p.quantity : null);
              
              if (item.availableQuantity !== baseQty) {
                item.availableQuantity = baseQty;
                changed = true;
              }
              
              if (item.variants && item.variants.length > 0 && p.variants) {
                // To safely update variant quantities
                const newVarStr = JSON.stringify(p.variants);
                const oldVarStr = JSON.stringify(item.variants);
                if (newVarStr !== oldVarStr) {
                  item.variants = p.variants;
                  changed = true;
                }
              }
            } else {
              // Product not found in DB anymore, set to 0
              if (item.availableQuantity !== 0) {
                item.availableQuantity = 0;
                changed = true;
              }
            }
          });
          
          if (changed) {
            this._save(currentItems);
            // Re-render slide cart without re-triggering evaluation to avoid infinite loop
            this.renderSlideCart(true);
          }
        }
        
        this._renderPromotions(data);
      }
    } else {
      console.error('Promotion evaluation failed with status:', res.status);
    }
  } catch (err) {
    console.error('Failed to evaluate promotions', err);
  } finally {
    if (totalEl) totalEl.style.opacity = '1';
  }
};

Cart._renderPromotions = function (data) {
  const footer = document.querySelector('.slide-cart-footer');
  if (!footer) return;

  // Remove existing promo wrapper if any
  let promoWrapper = document.getElementById('slide-cart-promo-wrapper');
  if (!promoWrapper) {
    promoWrapper = document.createElement('div');
    promoWrapper.id = 'slide-cart-promo-wrapper';

    // Insert before the subtotal element in the footer
    const subtotalEl = footer.querySelector('.slide-cart-subtotal');
    if (subtotalEl) {
      footer.insertBefore(promoWrapper, subtotalEl);
    } else {
      footer.prepend(promoWrapper);
    }
  }

  const { appliedPromotion, totalDiscount, freeShipping, unlockedGifts, progress } = data;
  let html = '';

  // 1. Evaluate Choice Gifts State First
  const choiceGifts = unlockedGifts.filter(g => g.type === 'CHOICE');
  const items = this.getItems();
  const hasFreeGiftItem = items.find(i => i.isFreeGift);
  
  // Security check: If they have a free gift in the cart, but are no longer eligible for it, remove it!
  if (hasFreeGiftItem) {
    let shouldRemove = false;
    if (choiceGifts.length === 0) {
      shouldRemove = true;
    } else {
      const allowedProductIds = choiceGifts.flatMap(cg => cg.products.map(p => p.id));
      if (!allowedProductIds.includes(hasFreeGiftItem.productId)) {
        shouldRemove = true;
      }
    }
    
    if (shouldRemove) {
      this.removeItem(hasFreeGiftItem.key);
      this.renderSlideCart(); // Re-render cart without the ineligible gift
      return; // Exit this function to prevent double rendering
    }
  }

  const hasFreeGift = !!hasFreeGiftItem;
  const pendingGiftChoice = choiceGifts.length > 0 && !hasFreeGift;

  // 2. Applied Promotion & Progress Bar
  // Show applied promotion message if they earned one
  if (appliedPromotion) {
    let rewardTexts = [];
    if (appliedPromotion.discountType === 'PERCENTAGE') rewardTexts.push(`خصم ${appliedPromotion.discountValue}%`);
    if (appliedPromotion.discountType === 'FIXED') rewardTexts.push(`خصم ${appliedPromotion.discountValue} ج.م`);
    if (appliedPromotion.isFreeShipping) rewardTexts.push('شحن مجاني');
    if (appliedPromotion.isFreeGift) rewardTexts.push('هدية مجانية');
    
    html += `
      <div style="background: #dcfce7; border: 1px solid #bbf7d0; border-radius: 8px; padding: 0; margin-bottom: 0; color: #166534; font-size: 0.9rem; font-weight: bold; text-align: center;">
        🎉 مبروك! لقد حصلت علي <strong>${rewardTexts.join(' و ')}</strong>
      </div>
    `;
  }

  // If they have a pending gift choice, hide the progress banner because the button will be shown instead
  if (progress && !pendingGiftChoice && progress.tiers && progress.tiers.length > 0 && (progress.percentage < 100 || !appliedPromotion)) {
    let msg = '';
    const nextTier = progress.tiers.find(t => t.target === progress.target);
    const rewardText = nextTier ? nextTier.rewardText : progress.nextRewardName;
    
    if (progress.percentage < 100) {
      msg = `أضف <strong>${progress.remaining} ج.م</strong> لتحصل علي <strong>${rewardText}</strong>`;
    } else {
      msg = `🎉 مبروك! وصلت لأعلى عرض: <strong>${rewardText}</strong>`;
    }

    const maxTarget = progress.tiers[progress.tiers.length - 1].target;
    const currentPercent = Math.min(100, (progress.current / maxTarget) * 100);

    const milestonesHtml = progress.tiers.map(t => {
      const percent = (t.target / maxTarget) * 100;
      const isReached = progress.current >= t.target;
      return `
        <div style="position: absolute; right: ${percent}%; top: -12px; transform: translateX(50%); display: flex; flex-direction: column; align-items: center; z-index: 2;">
          <div style="background: ${isReached ? '#8c6046' : '#e2e8f0'}; color: ${isReached ? '#fff' : '#475569'}; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 0.75rem; font-weight: bold; border: 2px solid #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
            ${isReached ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>' : t.target}
          </div>
        </div>
      `;
    }).join('');

    html += `
      <div style="background: #fff; margin-bottom: 16px;">
        <div style="position: relative; height: 6px; background: #e2e8f0; border-radius: 4px; margin: 24px 16px 12px 16px;">
          <!-- Active Track -->
          <div style="position: absolute; top: 0; bottom: 0; right: 0; width: ${currentPercent}%; background: #8c6046; border-radius: 4px; transition: width 0.3s ease;"></div>
          <!-- Milestones -->
          ${milestonesHtml}
        </div>
        <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: #64748b; font-weight: 600; padding: 0 16px;">
          <span>0 ج.م</span>
          <span>${maxTarget} ج.م</span>
        </div>
        <div style="text-align: center; margin-top: 12px; font-size: 0.8rem; font-weight: bold; color: #1e293b;">
          ${msg}
        </div>
      </div>
    `;
  }

  // 2. Manual Gifts (Removed because they are already displayed in the main green banner)

  // 3. Choice Gifts Button & Modal
  if (pendingGiftChoice) {
    // Render a button to open the modal
    html += `
      <button class="btn btn-primary btn-block" style="margin-bottom: 12px; display: flex; align-items: center; justify-content: center; gap: 8px;" onclick="document.getElementById('slide-cart-gift-modal').style.display='flex'">
      <span>اختر هديتك المجانية</span>
        <span style="font-size: 1.1rem;">🎁</span>
      </button>
    `;

    // Create the modal HTML
    let modalHtml = `
      <div id="slide-cart-gift-modal" class="modal-overlay" style="display: none; z-index: 100000; align-items: center; justify-content: center; position: fixed; inset: 0; background: rgba(0,0,0,0.5); padding: 16px;">
        <div class="modal" style="width: 100%; max-width: 400px; padding: 20px; background: #fff; border-radius: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.2);">
          <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
            <h3 class="modal-title" style="font-size: 1.1rem; font-weight: bold; margin: 0; color: #0f172a;">🎁 اختر هديتك المجانية</h3>
            <button class="modal-close" onclick="document.getElementById('slide-cart-gift-modal').style.display='none'" style="width: 28px; height: 28px; border-radius: 50%; background: #f1f5f9; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 1.1rem; color: #64748b; padding: 0;">×</button>
          </div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; max-height: 60vh; overflow-y: auto; padding-bottom: 8px; direction: rtl;">
    `;

    choiceGifts.forEach(cg => {
      cg.products.forEach(p => {
        modalHtml += `
          <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px; text-align: center; cursor: pointer; transition: all 0.2s; display: flex; flex-direction: column;" onmouseover="this.style.borderColor='var(--primary)'" onmouseout="this.style.borderColor='#e2e8f0'" onclick="Cart.addFreeGift('${p.id}', '${p.name.replace(/'/g, "\\'")}', '${p.image}')">
            <img src="${window.api?.optimizeImageUrl(p.image, 150) || p.image}" alt="${p.name}" width="150" height="150" loading="lazy" decoding="async" style="width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; margin: 0 auto 8px auto; display: block;">
            <div style="font-size: 0.85rem; height: 38px; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; margin-bottom: 8px; line-height: 1.4; color: #1e293b; font-weight: 600;">${p.name}</div>
            <button class="btn btn-sm btn-primary" style="width: 100%; padding: 8px; font-size: 0.9rem; font-weight: bold; margin-top: auto;">اختيار</button>
          </div>
        `;
      });
    });

    modalHtml += `
          </div>
        </div>
      </div>
    `;

    // Inject or update the modal in the body
    let existingModal = document.getElementById('slide-cart-gift-modal');
    if (existingModal) existingModal.remove();
    document.body.insertAdjacentHTML('beforeend', modalHtml);
  } else {
    // If no gifts available or already added, remove the modal
    let existingModal = document.getElementById('slide-cart-gift-modal');
    if (existingModal) existingModal.remove();
  }

  promoWrapper.innerHTML = html;

  // Update Footer Totals
  const totalEl = document.getElementById('slide-cart-total');
  if (totalEl) {
    const rawTotal = this.getTotal(); // note: this includes isFreeGift = 0 because we will set its unitPrice to 0
    const finalTotal = Math.max(0, rawTotal - totalDiscount);

    let totalHtml = '';
    if (totalDiscount > 0) {
      totalHtml += `<div style="text-decoration: line-through; color: #64748b; font-size: 0.85rem;">${formatPrice(rawTotal)}</div>`;
      totalHtml += `<div style="color: #ef4444; font-size: 0.85rem; font-weight: bold; margin-bottom: 4px;">خصم: ${formatPrice(totalDiscount)}</div>`;
    }
    if (freeShipping) {
      totalHtml += `<div style="color: #10b981; font-size: 0.85rem; font-weight: bold; margin-bottom: 4px;">شحن مجاني!</div>`;
    }
    totalHtml += `<div>${formatPrice(finalTotal)}</div>`;

    totalEl.innerHTML = totalHtml;
    totalEl.style.textAlign = 'left';
    totalEl.style.display = 'flex';
    totalEl.style.flexDirection = 'column';
    totalEl.style.alignItems = 'flex-end';
  }
};

Cart.addFreeGift = function (productId, name, image) {
  const modal = document.getElementById('slide-cart-gift-modal');
  if (modal) modal.style.display = 'none';

  const items = this._load();
  items.push({
    key: productId + '_free_gift',
    productId,
    name: name + ' (هدية مجانية)',
    imageUrl: image,
    basePrice: 0,
    salePrice: null,
    selectedOptions: [],
    unitPrice: 0,
    quantity: 1,
    isFreeGift: true
  });
  this._save(items);
  this.renderSlideCart();
};


// ── Mobile bottom nav cart count update ───────────────
Cart._updateBadge = (function (original) {
  return function () {
    original.call(this);
    const mobileBadge = document.getElementById('mobile-cart-count');
    if (mobileBadge) {
      const count = this.getCount();
      mobileBadge.textContent = count;
      mobileBadge.style.display = count > 0 ? 'flex' : 'none';
    }
  };
})(Cart._updateBadge);
// ── Handle BFcache (close cart when returning via back button) ──
// ── Handle BFcache (close cart when returning via back button) ──
window.addEventListener('pageshow', (event) => {
  if (event.persisted && window.Cart) {
    const overlay = document.getElementById('slide-cart-overlay');
    const cart = document.getElementById('slide-cart');
    if (overlay && cart) {
      overlay.classList.add('no-animation');
      cart.classList.add('no-animation');
      Cart.closeCart();
      setTimeout(() => {
        overlay.classList.remove('no-animation');
        cart.classList.remove('no-animation');
      }, 50);
    }
  }
});
