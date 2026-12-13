import js from './backend/node_modules/@eslint/js/src/index.js';
import globals from './backend/node_modules/globals/index.js';

const frontendCrossFileGlobals = {
  // Core shared helpers & API client
  api: 'readonly',
  API_BASE: 'readonly',
  formatPrice: 'readonly',
  optimizeImageUrl: 'readonly',
  SUNDURA_CONFIG: 'readonly',
  SunduraHelpers: 'readonly',
  showToast: 'readonly',
  showConfirmModal: 'readonly',
  showAdminNotification: 'readonly',
  requireAdmin: 'readonly',
  lockScroll: 'readonly',
  unlockScroll: 'readonly',
  Cart: 'readonly',
  cart: 'readonly',
  // CDN libraries
  XLSX: 'readonly',
  ExcelJS: 'readonly',
  saveAs: 'readonly',
  Sortable: 'readonly',
  MultiDrag: 'readonly',
  Chart: 'readonly',
  html2canvas: 'readonly',
  jsPDF: 'readonly',
  // Page-scoped window.* handlers referenced across inline HTML/scripts
  archiveSelected: 'readonly',
  autoSaveTransferInfo: 'readonly',
  closeBulkImportModal: 'readonly',
  closeGalleryModal: 'readonly',
  closeImageModal: 'readonly',
  closeModal: 'readonly',
  closeProductsModal: 'readonly',
  closeSelectModal: 'readonly',
  confirmMarkAsReady: 'readonly',
  editSection: 'readonly',
  handleCityChange: 'readonly',
  handleModalCityChange: 'readonly',
  markAsReady: 'readonly',
  openModal: 'readonly',
  openOrderDiscountModal: 'readonly',
  previewItemDiscount: 'readonly',
  recalcSummary: 'readonly',
  renderModalGovDropdown: 'readonly',
  renderModalProducts: 'readonly',
  renderModalZoneDropdown: 'readonly',
  renderPromoCard: 'readonly',
  saveOrderChanges: 'readonly',
  setupCustomerSearch: 'readonly',
  setupSearch: 'readonly',
  submitOrder: 'readonly',
  switchMainImage: 'readonly',
  syncOrderOffersAndTotals: 'readonly',
  toggleCustomerMode: 'readonly',
  unarchiveSelected: 'readonly',
  unselectAll: 'readonly',
  updateArchiveButton: 'readonly',
  updateBulkActions: 'readonly',
  updateBulkBar: 'readonly',
  updateDisabledOptions: 'readonly',
  updateFilterCounts: 'readonly',
  updatePaymentUI: 'readonly',
  updateProductSelectionUI: 'readonly',
  updateTotalPrice: 'readonly',
  updateVariantField: 'readonly',
  validateAllVariantRows: 'readonly',
  validateMainProductPrices: 'readonly',
  validateVariantRow: 'readonly'
};

export default [
  {
    ignores: [
      '**/node_modules/**',
      'backend/uploads/**',
      'archive/**',
      'admin-android-app/**',
      'mobile-admin/**',
      '.desloppify/**',
      'frontend/sw.js',
      'frontend/admin/sw.js'
    ]
  },
  {
    files: ['backend/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-debugger': 'error',
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-useless-escape': 'off'
    }
  },
  {
    files: ['frontend/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...frontendCrossFileGlobals
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-debugger': 'error',
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-useless-escape': 'off',
      'no-redeclare': 'off',
      'no-constant-condition': 'warn',
      'no-prototype-builtins': 'warn',
      'no-useless-assignment': 'warn'
    }
  }
];
