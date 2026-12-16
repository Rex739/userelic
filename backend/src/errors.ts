export class AppError extends Error {
  code: string;
  status: number;
  details?: object;
  constructor(status: number, code: string, message: string, details?: object, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (code: string, msg: string, details?: object) =>
  new AppError(400, code, msg, details);
export const notFound = (code: string, msg: string, details?: object) =>
  new AppError(404, code, msg, details);
export const conflict = (code: string, msg: string, details?: object) =>
  new AppError(409, code, msg, details);
export const providerUnavailable = (provider: string, cause?: unknown) =>
  new AppError(502, "provider_unavailable", `${provider} is unavailable`, { provider }, cause);
