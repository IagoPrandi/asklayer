export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(code: string, message: string) {
    super(code, message, 404);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(code, message, 409);
    this.name = 'ConflictError';
  }
}

export class InputError extends AppError {
  constructor(code: string, message: string) {
    super(code, message, 400);
    this.name = 'InputError';
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(code: string, message: string, statusCode = 503) {
    super(code, message, statusCode);
    this.name = 'ServiceUnavailableError';
  }
}
