import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, deleteSession } from "@/services/auth";
import { errorResponse } from "@/lib/http";

export async function POST() {
  try {
    const store = await cookies();
    const raw = store.get(SESSION_COOKIE_NAME)?.value;
    if (raw) {
      await deleteSession(raw);
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
