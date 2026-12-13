import { ApiErrorEnvelope } from "@fincore/shared-types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";

export class FinCoreApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly correlationId: string;
  public readonly details?: unknown;

  constructor(status: number, envelope: ApiErrorEnvelope["error"]) {
    super(envelope.message);
    this.name = "FinCoreApiError";
    this.status = status;
    this.code = envelope.code;
    this.correlationId = envelope.correlationId;
    this.details = envelope.details;
  }
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  accessToken?: string | null;
  reauthToken?: string | null;
  idempotencyKey?: string | null;
  signal?: AbortSignal;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.accessToken) {
    headers["Authorization"] = `Bearer ${options.accessToken}`;
  }
  if (options.reauthToken) {
    headers["X-Reauth-Token"] = options.reauthToken;
  }
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const errBody = (data as ApiErrorEnvelope | null)?.error ?? {
      code: "HTTP_ERROR",
      message: `Request failed with status ${response.status}`,
      correlationId: response.headers.get("x-correlation-id") ?? "unknown",
      timestamp: new Date().toISOString(),
    };
    throw new FinCoreApiError(response.status, errBody);
  }

  return data as T;
}
