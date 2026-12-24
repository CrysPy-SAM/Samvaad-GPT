// 🛡️ Strip MongoDB operator keys ($...) and prototype pollution keys recursively
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const sanitizeObject = (value, depth = 0) => {
  if (depth > 10 || value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeObject(item, depth + 1));
  }

  const clean = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key) || key.startsWith("$") || key.includes(".")) {
      continue;
    }
    clean[key] = sanitizeObject(value[key], depth + 1);
  }
  return clean;
};

export const sanitizeRequest = (req, res, next) => {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeObject(req.query);
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeObject(req.params);
  }
  next();
};
