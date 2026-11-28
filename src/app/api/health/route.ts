import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  // Opaque artifact identity for Phase 11 post-deploy verification; never reveal versions, stack traces, hostnames, or env names.
  const buildId = process.env.BUILD_ID?.trim() || "unversioned";
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, buildId });
  } catch {
    return Response.json({ ok: false, buildId }, { status: 500 });
  }
}
