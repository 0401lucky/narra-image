import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { AdminAccessError } from "@/lib/admin-permissions";

export function jsonOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ data }, init);
}

export function jsonError(message: string, status = 400, code?: string) {
  return NextResponse.json(
    code ? { code, error: message } : { error: message },
    { status },
  );
}

// Keep each endpoint's existing validation fallback while permission failures
// consistently signal forbidden (including on previously authenticated tabs).
export function jsonAdminError(error: unknown, fallback = 400) {
  return jsonError(getErrorMessage(error), error instanceof AdminAccessError ? error.status : fallback);
}

export async function parseJsonBody<T>(request: Request) {
  try {
    return (await request.json()) as T;
  } catch {
    throw new Error("请求体不是合法 JSON");
  }
}

export function getErrorMessage(error: unknown) {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "参数校验失败";
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "服务器开小差了";
}
