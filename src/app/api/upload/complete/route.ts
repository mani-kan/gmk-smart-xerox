
import { NextResponse } from "next/server";
import { Buffer } from "buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const jobId = String(body.jobId || "");
    const files = body.files;
    const colorMode = body.colorMode === "bw" ? "bw" : "color";
    const copies = Math.max(1, Math.min(100, Number(body.copies) || 1));
    const orientation =
      body.orientation === "landscape" ? "landscape" : "portrait";

    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return NextResponse.json(
        { success: false, message: "Invalid job ID." },
        { status: 400 }
      );
    }

    if (!Array.isArray(files) || files.length < 1 || files.length > 10) {
      return NextResponse.json(
        { success: false, message: "Invalid file list." },
        { status: 400 }
      );
    }

    const verifiedFiles = [];

    for (const file of files) {
      const storagePath = String(file.storagePath || "");
      const storedName = String(file.storedName || "");
      const originalName = String(file.originalName || "");

      if (
        !storagePath.startsWith(`uploads/${jobId}/`) ||
        storagePath.split("/").length !== 3 ||
        storagePath.split("/")[2] !== storedName ||
        !/^[a-zA-Z0-9.-]+$/.test(storedName) ||
        !originalName ||
        originalName.length > 255
      ) {
        throw new Error("Invalid uploaded file details.");
      }

      const { data, error } = await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .list(`uploads/${jobId}`, {
          search: storedName,
        });

      if (error) throw error;

      if (!data?.some((item) => item.name === storedName)) {
        throw new Error(`Uploaded file not found: ${originalName}`);
      }

      verifiedFiles.push({
        originalName,
        storedName,
        storagePath,
        size: Number(file.size) || 0,
        type: String(file.type || ""),
      });
    }

    const job = {
      jobId,
      status: "queued",
      paymentStatus: "pending",
      amountPaise: null,
      paymentMethod: null,
      colorMode,
      orientation,
      copies,
      printerName: "",
      totalFiles: verifiedFiles.length,
      completedFiles: 0,
      files: verifiedFiles,
      createdAt: new Date().toISOString(),
      message: "Documents uploaded. Waiting for shop printer.",
    };

    const { error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(
        `jobs/${jobId}.json`,
        Buffer.from(JSON.stringify(job)),
        {
          contentType: "application/json",
          upsert: false,
        }
      );

    if (error) throw error;

    return NextResponse.json({
      success: true,
      job,
      message: "Print job created successfully.",
    });
  } catch (error) {
    console.error("Job creation error:", error);

    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error
          ? error.message
          : "Unable to create print job.",
      },
      { status: 500 }
    );
  }
}
