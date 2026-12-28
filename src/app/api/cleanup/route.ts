
import { NextResponse } from "next/server";
import { Buffer } from "node:buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    // Protect cleanup API.
    const secret = process.env.CRON_SECRET;

    if (!secret) {
      return NextResponse.json(
        { success: false, message: "Cleanup secret not configured." },
        { status: 500 }
      );
    }

    const authHeader = request.headers.get("authorization");

    if (authHeader !== `Bearer ${secret}`) {
      return NextResponse.json(
        { success: false, message: "Unauthorized." },
        { status: 401 }
      );
    }

    // Find shop folders.
    const { data: shopFolders, error: shopError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .list("shops", { limit: 1000 });

    if (shopError) throw shopError;

    let deletedFiles = 0;
    let expiredJobs = 0;
    let skippedActiveJobs = 0;
    let failedJobs = 0;

    const now = Date.now();

    for (const folder of shopFolders || []) {
      if (!UUID_REGEX.test(folder.name)) continue;

      const shopId = folder.name;

      const { data: jobFiles, error: listError } =
        await supabaseAdmin.storage
          .from(SUPABASE_BUCKET)
          .list(`shops/${shopId}/jobs`, {
            limit: 1000,
          });

      if (listError) {
        console.error("Job list error:", shopId, listError);
        failedJobs++;
        continue;
      }

      for (const jobFile of jobFiles || []) {
        if (!jobFile.name.endsWith(".json")) continue;

        const jobPath =
          `shops/${shopId}/jobs/${jobFile.name}`;

        try {
          const { data: file, error: downloadError } =
            await supabaseAdmin.storage
              .from(SUPABASE_BUCKET)
              .download(jobPath);

          if (downloadError || !file) continue;

          const job = JSON.parse(await file.text());

          if (
            job.shopId !== shopId ||
            !job.expiresAt ||
            new Date(job.expiresAt).getTime() > now
          ) {
            continue;
          }

          // Never delete files while printing is active.
          if (
            ["queued", "downloading", "printing"].includes(
              job.status
            )
          ) {
            skippedActiveJobs++;
            continue;
          }

          const storagePaths = Array.isArray(job.files)
            ? job.files
                .map((item: { storagePath?: string }) =>
                  item.storagePath
                )
                .filter(
                  (path: unknown): path is string =>
                    typeof path === "string" &&
                    path.startsWith(
                      `shops/${shopId}/uploads/`
                    )
                )
            : [];

          if (storagePaths.length > 0) {
            const { error: removeError } =
              await supabaseAdmin.storage
                .from(SUPABASE_BUCKET)
                .remove(storagePaths);

            if (removeError) {
              console.error(
                "File deletion error:",
                jobPath,
                removeError
              );
              failedJobs++;
              continue;
            }

            deletedFiles += storagePaths.length;
          }

          // Prevent expired pending jobs from being approved.
          if (job.status === "pending") {
            job.status = "cancelled";
            job.message = "Upload expired after 24 hours.";
          }

          job.files = [];
          job.filesDeletedAt = new Date().toISOString();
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

          if (updateError) {
            console.error("Job update error:", jobPath, updateError);
            failedJobs++;
            continue;
          }

          expiredJobs++;
        } catch (error) {
          console.error("Cleanup job error:", jobPath, error);
          failedJobs++;
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: "Cleanup completed.",
      deletedFiles,
      expiredJobs,
      skippedActiveJobs,
      failedJobs,
    });
  } catch (error) {
    console.error("Cleanup API error:", error);

    return NextResponse.json(
      { success: false, message: "Cleanup failed." },
      { status: 500 }
    );
  }
}
