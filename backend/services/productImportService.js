/**
 * Product Import & Drive Image Service — handles Google Drive image re-hosting
 * and bulk CSV product/variant import.
 */
const fs = require('fs');
const csv = require('csv-parser');
const Product = require('../models/Product');
const Collection = require('../models/Collection');
const { isR2Configured, uploadToR2 } = require('../utils/r2');

function isDriveUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return url.includes('drive.google.com') || url.includes('googleusercontent.com');
}

async function processDriveUrlToStorage(url, prefix = 'product') {
  if (!isDriveUrl(url)) return url;

  if (!isR2Configured) {
    console.warn('⚠️ R2 not configured; keeping original Drive image URL');
    return url;
  }

  try {
    const fileIdMatch = url.match(/[-\w]{25,}/);
    const fileId = fileIdMatch ? fileIdMatch[0] : null;
    if (!fileId) return url;

    const downloadUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
    const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status} downloading Google Drive image`);
    const buffer = Buffer.from(await response.arrayBuffer());

    return await uploadToR2(buffer, `drive-${fileId}.jpg`, 'sundurashop', prefix);
  } catch (err) {
    console.error('Failed to upload drive image to R2:', err.message);
    return url;
  }
}

async function processDriveImages(body) {
  try {
    const prefix = (body.handle || body.name || 'product').replace(/[^a-zA-Z0-9\u0600-\u06FF-]/g, '-');
    const uploadedCache = new Map();

    const processUrlWithCache = async (url, itemPrefix) => {
      if (!url) return url;
      if (uploadedCache.has(url)) {
        return uploadedCache.get(url);
      }
      const uploadedUrl = await processDriveUrlToStorage(url, itemPrefix);
      uploadedCache.set(url, uploadedUrl);
      return uploadedUrl;
    };

    if (body.imageUrl) {
      body.imageUrl = await processUrlWithCache(body.imageUrl, prefix);
    }
    if (Array.isArray(body.images)) {
      for (let i = 0; i < body.images.length; i++) {
        body.images[i] = await processUrlWithCache(body.images[i], `${prefix}-${i + 1}`);
      }
    }
    if (Array.isArray(body.variants)) {
      for (let i = 0; i < body.variants.length; i++) {
        const v = body.variants[i];
        if (v.imageUrl) {
          v.imageUrl = await processUrlWithCache(v.imageUrl, `${prefix}-var-${i + 1}`);
        }
      }
    }
  } catch (err) {
    console.error('Error processing drive images:', err);
  }
}

function cleanPrice(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = val.toString().replace(/[^\d.]/g, '');
  return cleaned === '' ? 0 : parseFloat(cleaned);
}

function normalizeArabic(str) {
  if (!str) return '';
  return str.trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

async function importProductsFromCsv({
  filePath,
  deleteAll,
  createCollections,
  updateStorefrontCache,
  clearListCache,
  optimizeProductData
}) {
  if (deleteAll === 'true') {
    await Product.deleteMany({});
    await clearListCache();
  }

  const collections = await Collection.find({});
  const collectionMap = {};
  collections.forEach(c => {
    collectionMap[normalizeArabic(c.name)] = c._id;
  });

  const productsToSave = [];
  let currentProduct = null;

  const stream = fs.createReadStream(filePath).pipe(csv({
    mapHeaders: ({ header }) => header.toLowerCase().replace(/\ufeff/g, '').trim()
  }));

  for await (const row of stream) {
    const title = row['title'] ? row['title'].trim() : '';

    // 1. Detect New Product
    if (title) {
      currentProduct = {
        name: title,
        description: row['description'] || '',
        basePrice: cleanPrice(row['p-price']),
        salePrice: row['p-sale-price'] ? cleanPrice(row['p-sale-price']) : null,
        imageUrl: '',
        images: [],
        status: (row['status'] || 'active').toLowerCase(),
        quantity: (row['quantity'] === 'Available' || !row['quantity']) ? null : (parseInt(row['quantity']) || 0),
        collectionIds: [],
        options: [],
        variants: []
      };

      const imagesVal = row['images'];
      if (imagesVal) {
        const imgs = imagesVal.split(/\s+/).filter(url => url.startsWith('http'));
        currentProduct.images = imgs;
        currentProduct.imageUrl = imgs[0] || '';
      }

      const collectionsVal = row['collections'];
      if (collectionsVal) {
        const names = collectionsVal.split(',').map(n => n.trim()).filter(Boolean);
        for (const name of names) {
          const normName = normalizeArabic(name);
          if (collectionMap[normName]) {
            currentProduct.collectionIds.push(collectionMap[normName]);
          } else if (createCollections === 'true') {
            try {
              const newCol = new Collection({
                name,
                handle: name.toLowerCase().replace(/\s+/g, '-').replace(/[^\w\-]/g, '') || Date.now().toString()
              });
              await newCol.save();
              collectionMap[normName] = newCol._id;
              currentProduct.collectionIds.push(newCol._id);
            } catch (e) {
              console.error('Failed to auto-create collection:', name, e.message);
            }
          }
        }
      }
      productsToSave.push(currentProduct);
    }

    // 2. Extract Variant from CURRENT row
    if (currentProduct) {
      const combination = {};
      let hasVariantInfo = false;

      for (let i = 1; i <= 3; i++) {
        const optName = row[`option${i} name`] ? row[`option${i} name`].trim() : '';
        const optValue = row[`option${i} value`] ? row[`option${i} value`].trim() : '';

        if (optName && optValue) {
          hasVariantInfo = true;
          combination[optName] = optValue;

          let group = currentProduct.options.find(g => g.name === optName);
          if (!group) {
            group = { name: optName, values: [] };
            currentProduct.options.push(group);
          }
          if (!group.values.find(v => v.label === optValue)) {
            group.values.push({ label: optValue, price: 0 });
          }
        }
      }

      if (hasVariantInfo) {
        const variantPrice = cleanPrice(row['p-price']);
        const variantSalePrice = row['p-sale-price'] ? cleanPrice(row['p-sale-price']) : null;

        const variantData = {
          combination,
          price: variantPrice || currentProduct.basePrice,
          salePrice: variantSalePrice !== null ? variantSalePrice : currentProduct.salePrice,
          quantity: (row['quantity'] === 'Available' || !row['quantity']) ? null : (parseInt(row['quantity']) || 0),
          active: true,
          imageUrl: ''
        };

        const rowImages = row['images'];
        if (rowImages) {
          const imgs = rowImages.split(/\s+/).filter(url => url.startsWith('http'));
          if (imgs.length > 0) variantData.imageUrl = imgs[0];
        }

        currentProduct.variants.push(variantData);
      }
    }
  }

  // 3. Persist to DB
  let index = 0;
  const initialSortOrder = (deleteAll === 'true') ? 0 : await Product.countDocuments();

  for (const p of productsToSave) {
    p.sortOrder = initialSortOrder + index++;

    const saved = await Product.findOneAndUpdate(
      { name: p.name },
      p,
      { upsert: true, new: true, runValidators: true }
    ).lean();

    if (saved) {
      await updateStorefrontCache(saved._id, optimizeProductData(saved));
    }
  }

  return productsToSave.length;
}

module.exports = {
  processDriveUrlToStorage,
  processDriveImages,
  cleanPrice,
  normalizeArabic,
  importProductsFromCsv
};
