import { invalid } from './errors.js';
import { isValidIsoDate } from './dates.js';

/** Collects field errors so a client sees every problem at once. */
export class Validator {
  constructor() {
    this.errors = {};
  }

  fail(field, message) {
    this.errors[field] ??= message;
  }

  int(value, field, { min = 1, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
    if (value === undefined || value === null) {
      if (!optional) this.fail(field, 'is required');
      return undefined;
    }
    if (!Number.isInteger(value) || value < min || value > max) {
      this.fail(field, `must be an integer between ${min} and ${max}`);
      return undefined;
    }
    return value;
  }

  /** Same as int() but for query-string values, which arrive as strings. */
  qint(value, field, opts = {}) {
    if (value === undefined || value === '') return this.int(undefined, field, opts);
    if (!/^\d+$/.test(String(value))) {
      this.fail(field, 'must be a whole number');
      return undefined;
    }
    return this.int(Number(value), field, opts);
  }

  str(value, field, { max = 200, pattern, optional = false } = {}) {
    if (value === undefined || value === null) {
      if (!optional) this.fail(field, 'is required');
      return undefined;
    }
    if (typeof value !== 'string' || value.trim() === '' || value.trim().length > max) {
      this.fail(field, `must be a non-empty string of at most ${max} characters`);
      return undefined;
    }
    const trimmed = value.trim();
    if (pattern && !pattern.test(trimmed)) {
      this.fail(field, 'contains characters that are not allowed');
      return undefined;
    }
    return trimmed;
  }

  date(value, field, { optional = false } = {}) {
    if (value === undefined || value === null) {
      if (!optional) this.fail(field, 'is required');
      return undefined;
    }
    if (!isValidIsoDate(value)) {
      this.fail(field, 'must be a valid date in YYYY-MM-DD format');
      return undefined;
    }
    return value;
  }

  oneOf(value, field, allowed, { optional = false } = {}) {
    if (value === undefined || value === null || value === '') {
      if (!optional) this.fail(field, 'is required');
      return undefined;
    }
    if (!allowed.includes(value)) {
      this.fail(field, `must be one of: ${allowed.join(', ')}`);
      return undefined;
    }
    return value;
  }

  finish() {
    if (Object.keys(this.errors).length > 0) throw invalid(this.errors);
  }
}

/** Parses ?limit and ?offset (default 50, max 200). */
export function pagination(query, v) {
  const limit = v.qint(query.limit, 'limit', { min: 1, max: 200, optional: true }) ?? 50;
  const offset = v.qint(query.offset, 'offset', { min: 0, optional: true }) ?? 0;
  return { limit, offset };
}

/** Path ids: anything that is not a positive integer simply does not exist. */
export function toId(value) {
  return /^\d+$/.test(String(value)) && Number(value) > 0 ? Number(value) : null;
}
