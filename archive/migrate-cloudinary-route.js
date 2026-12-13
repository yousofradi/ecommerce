/**
 * Archived one-off migration route (formerly GET /api/seed/migrate-cloudinary).
 * Removed from backend/routes/seed.js because it was a completed one-off migration
 * and must not be publicly callable in production.
 */
const Product = require('../backend/models/Product');
const Collection = require('../backend/models/Collection');
const Setting = require('../backend/models/Setting');
const { uploadToCloudinary, isCloudinaryConfigured, optimizeCloudinaryUrl } = require('../backend/utils/cloudinary');

async function migrateCloudinaryHandler(req, res) {
  try {
    if (!isCloudinaryConfigured) {
      return res.status(400).json({
        error: 'Cloudinary is not configured! Please configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in your backend environment variables (on Render) before running this migration.'
      });
    }

    console.log('🏁 Cloudinary migration started...');
    const report = {
      productsProcessed: 0,
      productsUpdated: 0,
      collectionsProcessed: 0,
      collectionsUpdated: 0,
      settingsUpdated: false,
      errors: []
    };

    // 1. Migrate Products
    const products = await Product.find({});
    report.productsProcessed = products.length;

    for (const product of products) {
      let isUpdated = false;

      if (product.imageUrl) {
        if (product.imageUrl.includes('assets.wuiltstore.com')) {
          try {
            const newUrl = await uploadToCloudinary(product.imageUrl, 'ecommerce-products');
            if (newUrl && newUrl !== product.imageUrl) {
              product.imageUrl = newUrl;
              isUpdated = true;
            }
          } catch (err) {
            report.errors.push(`Product main image error (${product.name}): ${err.message}`);
          }
        } else if (product.imageUrl.includes('res.cloudinary.com')) {
          const optUrl = optimizeCloudinaryUrl(product.imageUrl);
          if (optUrl !== product.imageUrl) {
            product.imageUrl = optUrl;
            isUpdated = true;
          }
        }
      }

      if (product.images && product.images.length > 0) {
        const newImages = [];
        let galleryChanged = false;
        for (const imgUrl of product.images) {
          if (imgUrl) {
            if (imgUrl.includes('assets.wuiltstore.com')) {
              try {
                const newUrl = await uploadToCloudinary(imgUrl, 'ecommerce-products');
                newImages.push(newUrl);
                galleryChanged = true;
              } catch (err) {
                newImages.push(imgUrl);
                report.errors.push(`Product gallery image error (${product.name}): ${err.message}`);
              }
            } else if (imgUrl.includes('res.cloudinary.com')) {
              const optUrl = optimizeCloudinaryUrl(imgUrl);
              newImages.push(optUrl);
              if (optUrl !== imgUrl) galleryChanged = true;
            } else {
              newImages.push(imgUrl);
            }
          }
        }
        if (galleryChanged) {
          product.images = newImages;
          isUpdated = true;
        }
      }

      if (isUpdated) {
        await product.save();
        report.productsUpdated++;
      }
    }

    // 2. Migrate Collections
    const collections = await Collection.find({});
    report.collectionsProcessed = collections.length;

    for (const collection of collections) {
      if (collection.imageUrl) {
        if (collection.imageUrl.includes('assets.wuiltstore.com')) {
          try {
            const newUrl = await uploadToCloudinary(collection.imageUrl, 'ecommerce-collections');
            if (newUrl && newUrl !== collection.imageUrl) {
              collection.imageUrl = newUrl;
              await collection.save();
              report.collectionsUpdated++;
            }
          } catch (err) {
            report.errors.push(`Collection image error (${collection.name}): ${err.message}`);
          }
        } else if (collection.imageUrl.includes('res.cloudinary.com')) {
          const optUrl = optimizeCloudinaryUrl(collection.imageUrl);
          if (optUrl !== collection.imageUrl) {
            collection.imageUrl = optUrl;
            await collection.save();
            report.collectionsUpdated++;
          }
        }
      }
    }

    // 3. Migrate Global Settings (Logo, Favicon, Preview)
    const globalSettings = await Setting.findOne({ key: 'sundura_global_settings' });
    if (globalSettings && globalSettings.value) {
      let settingsChanged = false;
      const settingsVal = { ...globalSettings.value };

      for (const field of ['storeLogo', 'storeFavicon', 'storePreview']) {
        if (!settingsVal[field]) continue;
        if (settingsVal[field].includes('assets.wuiltstore.com')) {
          try {
            settingsVal[field] = await uploadToCloudinary(settingsVal[field], 'ecommerce-branding');
            settingsChanged = true;
          } catch (err) {
            report.errors.push(`${field} upload error: ${err.message}`);
          }
        } else if (settingsVal[field].includes('res.cloudinary.com')) {
          const optUrl = optimizeCloudinaryUrl(settingsVal[field]);
          if (optUrl !== settingsVal[field]) {
            settingsVal[field] = optUrl;
            settingsChanged = true;
          }
        }
      }

      if (settingsChanged) {
        globalSettings.value = settingsVal;
        globalSettings.markModified('value');
        await globalSettings.save();
        report.settingsUpdated = true;

        try {
          const redis = require('../backend/utils/redis');
          if (redis && typeof redis.del === 'function') {
            await redis.del('setting:sundura_global_settings');
          }
        } catch (e) {}
      }
    }

    try {
      const cache = require('../backend/utils/cache');
      await cache.clearPrefix('storefront:products:list:');
      await cache.del('storefront:collections:list');
    } catch (e) {}

    res.json({ success: true, message: 'Cloudinary migration complete!', report });
  } catch (err) {
    console.error('❌ Cloudinary migration failed:', err);
    res.status(500).json({ error: 'Migration failed: ' + err.message });
  }
}

module.exports = { migrateCloudinaryHandler };
