const mongoose = require('mongoose');

const shippingSchema = new mongoose.Schema({
  city: { type: String, required: true, unique: true },
  cityOtherName: { type: String },
  bostaCityId: { type: String }, // legacy, no longer used
  fee: { type: Number, required: true, default: 0 },
  zones: [{
    name: { type: String },
    otherName: { type: String },
    zoneName: { type: String },
    zoneOtherName: { type: String },
    districtOtherName: { type: String },
    bostaZoneId: { type: String }, // legacy, no longer used
    bostaDistrictId: { type: String }, // legacy, no longer used
    bostaAvailable: { type: Boolean, default: true }, // legacy, no longer used
    dropOffAvailability: { type: Boolean, default: true }
  }]
}, { timestamps: true });

module.exports = mongoose.model('Shipping', shippingSchema);
