
import { NextRequest, NextResponse } from "next/server";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_STATUSES = [
  "queued",
  "downloading",
  "printing",
  "completed",
  "failed",
];

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await params;
    const shopId = request.nextUrl.searchParams.get("shop")?.trim();

    if (!UUID_REGEX.test(jobId) || !shopId || !UUID_REGEX.test(shopId)) {
      return NextResponse.json(
        { success: false, message: "Invalid request" },
        { status: 400 }
      );
    }

    // Verify shop
    const { data: shopBlob, error: shopError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}.json`);

    if (shopError || !shopBlob) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    const shop = JSON.parse(await shopBlob.text());

    if (shop.shopId !== shopId || shop.active !== true) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    // Fetch job only from this shop
    const { data: jobBlob, error: jobError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}/jobs/${jobId}.json`);

    if (jobError || !jobBlob) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    const job = JSON.parse(await jobBlob.text());

    // Prevent cross-shop job access
    if (job.jobId !== jobId || job.shopId !== shopId) {
      return NextResponse.json(
        { success: false, message: "Job not found" },
        { status: 404 }
      );
    }

    const status = ALLOWED_STATUSES.includes(job.status)
      ? job.status
      : "queued";

    return NextResponse.json(
      {
        success: true,
        job: {
          jobId,
          status,
          message: String(
            job.message || "Your job is being processed."
          ),
          totalFiles: Array.isArray(job.files)
            ? job.files.length
            : 0,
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
