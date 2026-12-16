const crypto = require('node:crypto');
const schema = require('../../core/dedicated/dedicated_hipaa_phi_isolated_vpc_zone_schema');

// Synthetic outer framing only. No patient data, credentials or MLS decryption material.
const fixture = () => {
  const bytes = crypto.randomBytes(schema.BLOCK + 9000);
  bytes.writeUInt32BE(0x00010002);
  bytes[4] = 4;
  bytes[17] = 1;
  bytes[18] = 0;
  bytes[19] = 28;
  bytes.writeUInt32BE(0x80000000 + bytes.length - 52, 48);
  return bytes;
};

module.exports = fixture;
