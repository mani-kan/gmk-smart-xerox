
import { NextRequest, NextResponse } from "next/server";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await params;

    if (!UUID_REGEX.test(jobId)) {
      return NextResponse.json(
        { success: false, message: "Invalid job ID" },
        { status: 400 }
      );
    }

    const { data: blob, error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .download(`jobs/${jobId}.json`);

    if (error || !blob) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    const job = JSON.parse(await blob.text());

    const allowedStatuses = [
      "queued",
      "downloading",
      "printing",
      "payment_pending",
      "paid",
      "completed",
      "failed",
    ];

    const status = allowedStatuses.includes(job.status)
      ? job.status
      : "queued";

    return NextResponse.json(
      {
        success: true,
        job: {
          jobId,
          status,
          message: String(job.message || "Your job is being processed."),
          totalFiles: Array.isArray(job.files) ? job.files.length : 0,
          completedFiles: Number(job.completedFiles || 0),
          updatedAt: job.updatedAt || job.createdAt || null,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("Customer job status error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to fetch job status" },
      { status: 500 }
    );
  }
}
