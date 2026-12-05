
import { NextRequest, NextResponse } from "next/server";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isAuthorized(request: NextRequest) {
  const token = process.env.GMK_AGENT_TOKEN;

  return Boolean(
    token &&
      request.headers.get("authorization") === `Bearer ${token}`
  );
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthorized(request)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    const { data: storageFiles, error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .list("jobs", {
        limit: 100,
        sortBy: { column: "created_at", order: "asc" },
      });

    if (error) throw error;

    const jobs = [];

    for (const storageFile of storageFiles || []) {
      if (!storageFile.name.endsWith(".json")) continue;

      const jobId = storageFile.name.slice(0, -5);
      if (!UUID_REGEX.test(jobId)) continue;

      const { data: blob, error: downloadError } =
        await supabaseAdmin.storage
          .from(SUPABASE_BUCKET)
          .download(`jobs/${storageFile.name}`);

      if (downloadError || !blob) continue;

      let job: any;

      try {
        job = JSON.parse(await blob.text());
      } catch {
        continue;
      }

      if (job.status !== "queued") continue;
      if (!Array.isArray(job.files) || job.files.length < 1) continue;

      const filesWithUrls = [];

      for (const file of job.files) {
        if (
          typeof file.storagePath !== "string" ||
          !file.storagePath.startsWith(`uploads/${jobId}/`)
        ) {
          continue;
        }

        const { data: signed, error: signedError } =
          await supabaseAdmin.storage
            .from(SUPABASE_BUCKET)
            .createSignedUrl(file.storagePath, 300);

        if (signedError || !signed?.signedUrl) {
          throw signedError || new Error("Could not create download URL.");
        }

        filesWithUrls.push({
          ...file,
          downloadUrl: signed.signedUrl,
        });
      }

      if (filesWithUrls.length !== job.files.length) continue;

      jobs.push({
        ...job,
        files: filesWithUrls,
      });
    }

    return NextResponse.json({ success: true, jobs });
  } catch (error) {
    console.error("Agent jobs GET error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to fetch cloud jobs" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!isAuthorized(request)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { jobId } = body;

    if (!UUID_REGEX.test(String(jobId || ""))) {
      return NextResponse.json(
        { success: false, message: "Invalid job ID" },
        { status: 400 }
      );
    }

    const allowedStatuses = [
      "queued",
      "downloading",
      "printing",
      "payment_pending",
      "paid",
      "failed",
    ];

    const allowedPaymentStatuses = ["pending", "paid"];

    if (
      body.status !== undefined &&
      !allowedStatuses.includes(body.status)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid job status" },
        { status: 400 }
      );
    }

    if (
      body.paymentStatus !== undefined &&
      !allowedPaymentStatuses.includes(body.paymentStatus)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid payment status" },
        { status: 400 }
      );
    }

    const path = `jobs/${jobId}.json`;

    const { data: blob, error: downloadError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(path);

    if (downloadError || !blob) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    const job = JSON.parse(await blob.text());

    if (body.status !== undefined) job.status = body.status;
    if (body.message !== undefined) job.message = String(body.message).slice(0, 500);
    if (body.printerName !== undefined) job.printerName = String(body.printerName).slice(0, 200);

    if (body.completedFiles !== undefined) {
      const count = Number(body.completedFiles);
      if (!Number.isInteger(count) || count < 0 || count > 10) {
        return NextResponse.json(
          { success: false, message: "Invalid completed file count" },
          { status: 400 }
        );
      }
      job.completedFiles = count;
    }

    if (body.amountPaise !== undefined) {
      const amount = body.amountPaise;
      if (
        amount !== null &&
        (!Number.isInteger(amount) || amount < 0 || amount > 10000000)
      ) {
        return NextResponse.json(
          { success: false, message: "Invalid payment amount" },
          { status: 400 }
        );
      }
      job.amountPaise = amount;
    }

    if (body.paymentStatus !== undefined) {
      job.paymentStatus = body.paymentStatus;
    }

    if (body.paymentMethod !== undefined) {
      job.paymentMethod =
        body.paymentMethod === "upi" || body.paymentMethod === "cash"
          ? body.paymentMethod
          : null;
    }

    job.updatedAt = new Date().toISOString();

    const { error: uploadError } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(path, JSON.stringify(job), {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw uploadError;

    return NextResponse.json({ success: true, job });
  } catch (error) {
    console.error("Agent jobs PATCH error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to update cloud job" },
      { status: 500 }
    );
  }
}
