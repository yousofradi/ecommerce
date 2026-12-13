const mongoose = require('mongoose');

const shippingSchema = new mongoose.Schema({
  city: { type: String, required: true, unique: true },
  cityOtherName: { type: String },
  fee: { type: Number, required: true, default: 0 },
  zones: [{
    name: { type: String },
    otherName: { type: String },
    zoneName: { type: String },
    zoneOtherName: { type: String },
    districtOtherName: { type: String },
    dropOffAvailability: { type: Boolean, default: true }
  }]
}, { timestamps: true });

module.exports = mongoose.model('Shipping', shippingSchema);
