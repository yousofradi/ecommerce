/**
 * Shared Frontend Helpers & Config Constants — used by both storefront and admin pages.
 */
(function (global) {
  const SUNDURA_CONFIG = Object.freeze({
    STORE_NAME: 'SunduraShop',
    CURRENCY_SYMBOL: 'ج.م',
    CURRENCY_LOCALE: 'ar-EG',
    FALLBACK_LOGO: '/assets/logo.webp',
    NO_IMAGE_PLACEHOLDER: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDAwIiBoZWlnaHQ9IjMwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjMwMCIgZmlsbD0iI2Y1ZjVmNSIvPjx0ZXh0IHg9IjUwJSIgeT0iNTAlIiBmb250LWZhbWlseT0ic2Fucy1zZXJpZiIgZm9udC1zaXplPSIxOCIgZmlsbD0iI2FhYSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZHk9Ii4zZW0iPk5vIEltYWdlPC90ZXh0Pjwvc3ZnPg==',
    CLOUDINARY_THUMB_WIDTH: 150,
    CLOUDINARY_CARD_WIDTH: 400,
    DEFAULT_REQUEST_TIMEOUT_MS: 15000,
    API_PLACEHOLDER_TOKEN: 'API_URL' + '_PLACEHOLDER'
  });

  function formatPrice(p) {
    return `${Math.round(Number(p || 0)).toLocaleString(SUNDURA_CONFIG.CURRENCY_LOCALE, { useGrouping: false })} ${SUNDURA_CONFIG.CURRENCY_SYMBOL}`;
  }

  function optimizeImageUrl(url, width) {
    if (!url || typeof url !== 'string') {
      return SUNDURA_CONFIG.NO_IMAGE_PLACEHOLDER;
    }

    // Bypass if it's already an R2 URL (pre-optimized by backend sharp)
    if (url.includes('r2.dev') || url.includes('r2.cloudflarestorage.com') || url.includes('pub-')) {
      return url;
    }

    if (url.includes('res.cloudinary.com')) {
      const cleanUrl = url.replace(/\.(png|jpe?g|gif)$/i, '.webp');
      const parts = cleanUrl.split('/upload/');
      if (parts.length === 2) {
        const prefix = parts[0] + '/upload';
        const rest = parts[1].replace(/^(?:[a-z]+_[^/,]+(?:,[a-z]+_[^/,]+)*)\//i, '');

        if (width) {
          const w = width <= SUNDURA_CONFIG.CLOUDINARY_THUMB_WIDTH
            ? SUNDURA_CONFIG.CLOUDINARY_THUMB_WIDTH
            : SUNDURA_CONFIG.CLOUDINARY_CARD_WIDTH;
          return `${prefix}/f_auto,q_auto:eco,w_${w}/${rest}`;
        }
        return `${prefix}/${rest}`;
      }
    }
    return url;
  }

  global.SUNDURA_CONFIG = SUNDURA_CONFIG;
  global.formatPrice = formatPrice;
  global.optimizeImageUrl = optimizeImageUrl;
  global.SunduraHelpers = {
    SUNDURA_CONFIG,
    formatPrice,
    optimizeImageUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);
