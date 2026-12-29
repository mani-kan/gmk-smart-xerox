
import { NextRequest, NextResponse } from "next/server";
import { Buffer } from "node:buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

function error(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

async function authenticate(request: NextRequest) {
  const shopId = request.headers.get("x-shop-id")?.trim();

  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  if (!shopId || !/^[0-9a-f-]{36}$/i.test(shopId) || !token) {
    console.warn("AUTH CHECK: Missing or invalid headers", {
      hasShopId: Boolean(shopId),
      validShopId: Boolean(shopId && /^[0-9a-f-]{36}$/i.test(shopId)),
      hasToken: Boolean(token),
    });
    return null;
  }

  const { data, error: downloadError } =
    await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .download(`shops/${shopId}.json`);

  if (downloadError || !data) {
    console.error("AUTH CHECK: Shop file download failed", {
      shopId,
      error: downloadError?.message || "No data",
    });
    return null;
  }

  try {
    const shop = JSON.parse(await data.text());

    const shopIdMatch = shop.shopId === shopId;
    const activeMatch = shop.active === true;
    const tokenMatch = shop.agentToken === token;

    console.log("AUTH CHECK:", {
      shopIdMatch,
      activeMatch,
      tokenMatch,
    });

    if (!shopIdMatch || !activeMatch || !tokenMatch) {
      return null;
    }

    const expiryTime = shop.subscriptionExpiresAt
      ? new Date(shop.subscriptionExpiresAt).getTime()
      : 0;

    return {
      shopId,
      subscriptionActive:
        Number.isFinite(expiryTime) && expiryTime > Date.now(),
    };
  } catch (e) {
    console.error("AUTH CHECK: Invalid shop JSON", e);
    return null;
  }
}

// -------------------------------------
// GET: PENDING APPROVALS
// -------------------------------------

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticate(request);

    if (!auth) return error("Unauthorized.", 401);

    if (!auth.subscriptionActive) {
      return error("Shop subscription expired.", 403);
    }

    const { shopId } = auth;
    const folder = `shops/${shopId}/jobs`;

    const { data: files, error: listError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .list(folder, { limit: 100 });

    if (listError) throw listError;

    const jobs = [];

    for (const file of files || []) {
      if (!file.name.endsWith(".json")) continue;

      const jobId = file.name.replace(/\.json$/i, "");

      if (!/^[0-9a-f-]{36}$/i.test(jobId)) continue;

      const { data } = await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`${folder}/${file.name}`);

      if (!data) continue;

      let job;

      try {
        job = JSON.parse(await data.text());
      } catch {
        continue;
      }

      if (
        job.shopId !== shopId ||
        job.jobId !== jobId ||
        job.status !== "pending"
      ) {
        continue;
      }

      jobs.push({
        jobId: job.jobId,
        printerName: job.printerName,
        totalFiles: job.files?.length || 0,
        copies: job.copies || 1,
        createdAt: job.createdAt,
      });
    }

    return NextResponse.json({ success: true, jobs });
  } catch (e) {
    console.error("Approval GET error:", e);
    return error("Could not load pending jobs.", 500);
  }
}

// -------------------------------------
// PATCH: ACCEPT / CANCEL
// -------------------------------------

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticate(request);

    if (!auth) return error("Unauthorized.", 401);

    if (!auth.subscriptionActive) {
      return error("Shop subscription expired.", 403);
    }

    const { shopId } = auth;

    const body = await request.json().catch(() => null);
    const jobId = body?.jobId;
    const action = body?.action;

    if (
      typeof jobId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(jobId) ||
      !["accept", "cancel"].includes(action)
    ) {
      return error("Invalid request.", 400);
    }

    const jobPath = `shops/${shopId}/jobs/${jobId}.json`;

    const { data, error: downloadError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(jobPath);

    if (downloadError || !data) {
      return error("Job not found.", 404);
    }

    let job;

    try {
      job = JSON.parse(await data.text());
    } catch {
      return error("Invalid job data.", 500);
    }

    if (job.shopId !== shopId || job.jobId !== jobId) {
      return error("Access denied.", 403);
    }

    if (job.status !== "pending") {
      return error("This job is no longer pending.", 409);
    }

    job.status = action === "accept" ? "queued" : "cancelled";

    job.message =
      action === "accept"
        ? "Approved by shop owner."
        : "Cancelled by shop owner.";

    job.updatedAt = new Date().toISOString();

    const { error: uploadError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .upload(jobPath, Buffer.from(JSON.stringify(job)), {
          contentType: "application/json",
          upsert: true,
        });

    if (uploadError) throw uploadError;

    return NextResponse.json({
      success: true,
      status: job.status,
      message: job.message,
    });
  } catch (e) {
    console.error("Approval PATCH error:", e);
    return error("Could not update job.", 500);
  }
}
