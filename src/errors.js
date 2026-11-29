/** An error that maps cleanly to an HTTP response. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what, id) => new AppError(404, 'NOT_FOUND', `${what} ${id} not found`);
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const invalid = (details) => new AppError(422, 'VALIDATION_ERROR', 'Request validation failed', details);
