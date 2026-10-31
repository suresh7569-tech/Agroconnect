const crypto = require("crypto");

const TTL_MS = 5 * 60 * 1000; // OTP valid for 5 minutes
const MAX_ATTEMPTS = 5;

const store = new Map(); // phone -> { hash, expiresAt, attempts }
const hash = (c) => crypto.createHash("sha256").update(String(c)).digest("hex");

exports.generateOtp = async (phone) => {
  const code = crypto.randomInt(100000, 1000000).toString();
  store.set(phone, { hash: hash(code), expiresAt: Date.now() + TTL_MS, attempts: 0 });
  console.log(`\n=== OTP for ${phone}: ${code} (valid 5 min) ===\n`);
  return true;
};

exports.verifyOtp = async (phone, code) => {
  const rec = store.get(phone);
  if (!rec) return { ok: false, reason: "no_otp" };

  if (Date.now() > rec.expiresAt || ++rec.attempts > MAX_ATTEMPTS) {
    store.delete(phone);
    return { ok: false, reason: "expired" };
  }
  if (rec.hash !== hash(code)) return { ok: false, reason: "mismatch" };

  store.delete(phone);
  return { ok: true };
};