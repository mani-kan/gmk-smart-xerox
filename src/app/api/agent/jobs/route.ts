
import { NextRequest, NextResponse } from "next/server";
import { Buffer } from "node:buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const ALLOWED_STATUSES = [
  "queued",
  "downloading",
  "printing",
  "completed",
  "failed",
] as const;

type JobStatus = (typeof ALLOWED_STATUSES)[number];

type AgentAuth = {
  shopId: string;
  subscriptionActive: boolean;
};

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

// -------------------------------------
// SHOP AUTHENTICATION + SUBSCRIPTION
// -------------------------------------

async function authenticateAgent(
  request: NextRequest
): Promise<AgentAuth | null> {
  const shopId = request.headers.get("x-shop-id")?.trim();

  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  if (
    !shopId ||
    !/^[0-9a-f-]{36}$/i.test(shopId) ||
    !token
  ) {
    return null;
  }

  const { data, error } = await supabaseAdmin.storage
    .from(SUPABASE_BUCKET)
    .download(`shops/${shopId}.json`);

  if (error || !data) return null;

  try {
    const shop = JSON.parse(await data.text());

    if (
      shop.shopId !== shopId ||
      shop.active !== true ||
      typeof shop.agentToken !== "string" ||
      shop.agentToken !== token
    ) {
      return null;
    }

    const expiryTime = shop.subscriptionExpiresAt
      ? new Date(shop.subscriptionExpiresAt).getTime()
      : 0;

    const subscriptionActive =
      Number.isFinite(expiryTime) &&
      expiryTime > Date.now();

    return {
      shopId,
      subscriptionActive,
    };
  } catch {
    return null;
  }
}

// -------------------------------------
// SAFE JOB FILE PATH
// -------------------------------------

function isValidStoragePath(
  storagePath: unknown,
  shopId: string
): storagePath is string {
  if (typeof storagePath !== "string") return false;

  const expectedPrefix = `shops/${shopId}/uploads/`;

  return (
    storagePath.startsWith(expectedPrefix) &&
    !storagePath.includes("..") &&
    !storagePath.includes("\\")
  );
}

// -------------------------------------
// GET: FETCH THIS SHOP'S QUEUED JOBS
// -------------------------------------

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateAgent(request);

    if (!auth) {
      return jsonError("Unauthorized agent.", 401);
    }

    if (!auth.subscriptionActive) {
      return jsonError("Shop subscription expired.", 403);
    }

    const { shopId } = auth;
    const jobsFolder = `shops/${shopId}/jobs`;

    const { data: files, error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .list(jobsFolder, { limit: 100 });

    if (error) throw error;

    const jobs = [];

    for (const file of files || []) {
      if (!file.name.endsWith(".json")) continue;

      const jobId = file.name.replace(/\.json$/i, "");

      if (!/^[0-9a-f-]{36}$/i.test(jobId)) continue;

      const jobPath = `${jobsFolder}/${file.name}`;

      const { data: jobBlob, error: downloadError } =
        await supabaseAdmin.storage
          .from(SUPABASE_BUCKET)
          .download(jobPath);

      if (downloadError || !jobBlob) continue;

      let job;

      try {
        job = JSON.parse(await jobBlob.text());
      } catch {
        console.error("Invalid cloud job JSON:", jobPath);
        continue;
      }

      if (
        job.shopId !== shopId ||
        job.jobId !== jobId ||
        job.status !== "queued" ||
        !Array.isArray(job.files) ||
        job.files.length < 1 ||
        job.files.length > 10
      ) {
        continue;
      }

      const jobFiles = [];

      for (const item of job.files) {
        if (
          !item ||
          !isValidStoragePath(item.storagePath, shopId)
        ) {
          throw new Error("Invalid job file storage path.");
        }

        const { data: signed, error: signedError } =
          await supabaseAdmin.storage
            .from(SUPABASE_BUCKET)
            .createSignedUrl(item.storagePath, 3600);

        if (signedError || !signed?.signedUrl) {
          throw new Error(
            signedError?.message || "Could not create file URL."
          );
        }

        jobFiles.push({
          originalName: String(
            item.originalName || "document.pdf"
          ),
          signedUrl: signed.signedUrl,
        });
      }

      jobs.push({
        ...job,
        files: jobFiles,
      });
    }

    return NextResponse.json({
      success: true,
      jobs,
    });
  } catch (error) {
    console.error("Agent GET error:", error);

    return jsonError("Could not fetch jobs.", 500);
  }
}

// -------------------------------------
// PATCH: UPDATE THIS SHOP'S JOB
// -------------------------------------

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateAgent(request);

    if (!auth) {
      return jsonError("Unauthorized agent.", 401);
    }

    const { shopId, subscriptionActive } = auth;

    let body;

    try {
      body = await request.json();
    } catch {
      return jsonError("Invalid JSON request.", 400);
    }

    const {
      jobId,
      status,
      message,
      printerName,
      completedFiles,
    } = body || {};

    if (
      typeof jobId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(jobId)
    ) {
      return jsonError("Invalid Job ID.", 400);
    }

    if (!ALLOWED_STATUSES.includes(status as JobStatus)) {
      return jsonError("Invalid job status.", 400);
    }

    const jobPath = `shops/${shopId}/jobs/${jobId}.json`;

    const { data: jobBlob, error: jobError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(jobPath);

    if (jobError || !jobBlob) {
      return jsonError("Job not found.", 404);
    }

    let job;

    try {
      job = JSON.parse(await jobBlob.text());
    } catch {
      return jsonError("Invalid job data.", 500);
    }

    if (
      job.shopId !== shopId ||
      job.jobId !== jobId
    ) {
      return jsonError("Access denied.", 403);
    }

    const currentStatus = job.status;
    const nextStatus = status as JobStatus;

    // Expired shops cannot start new jobs.
    // Already-running jobs may finish safely.
    if (
      !subscriptionActive &&
      !["downloading", "printing"].includes(currentStatus)
    ) {
      return jsonError("Shop subscription expired.", 403);
    }

    const allowedTransitions: Record<string, string[]> = {
      queued: ["downloading", "failed"],
      downloading: ["printing", "failed"],
      printing: ["completed", "failed"],
      completed: [],
      failed: [],
    };

    if (
      !allowedTransitions[currentStatus]?.includes(nextStatus) &&
      currentStatus !== nextStatus
    ) {
      return jsonError(
        `Invalid status transition: ${currentStatus} to ${nextStatus}.`,
        409
      );
    }

    job.status = nextStatus;

    if (typeof message === "string") {
      job.message = message.slice(0, 500);
    }

    if (typeof printerName === "string") {
      job.printerName = printerName.slice(0, 200);
    }

    if (completedFiles !== undefined) {
      const totalFiles = Array.isArray(job.files)
        ? job.files.length
        : 0;

      if (
        !Number.isInteger(completedFiles) ||
        completedFiles < 0 ||
        completedFiles > totalFiles
      ) {
        return jsonError("Invalid completed file count.", 400);
      }

      job.completedFiles = completedFiles;
    }

    if (nextStatus === "completed") {
      job.completedFiles = Array.isArray(job.files)
        ? job.files.length
        : job.completedFiles || 0;

      job.completedAt = new Date().toISOString();
    }

    if (nextStatus === "failed") {
      job.failedAt = new Date().toISOString();
    }

    job.updatedAt = new Date().toISOString();

    const { error: updateError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .upload(
          jobPath,
          Buffer.from(JSON.stringify(job)),
          {
            contentType: "application/json",
            upsert: true,
          }
        );

    if (updateError) throw updateError;

    return NextResponse.json({
      success: true,
      message: "Job updated.",
      jobId,
      status: job.status,
    });
  } catch (error) {
    console.error("Agent PATCH error:", error);

    return jsonError("Could not update job.", 500);
  }
}
