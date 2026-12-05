
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { Buffer } from "buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_FILES = 10;

const ALLOWED_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

export async function POST(request: Request) {
  const uploadedPaths: string[] = [];

  try {
    const formData = await request.formData();
    const files = formData.getAll("files").filter(
      (item): item is File => item instanceof File
    );

    const colorMode = formData.get("colorMode") === "bw"
      ? "bw"
      : "color";

    if (files.length === 0 || files.length > MAX_FILES) {
      return NextResponse.json(
        { success: false, message: "Upload 1 to 10 files." },
        { status: 400 }
      );
    }

    const jobId = randomUUID();
    const jobFiles = [];

    for (const file of files) {
      if (!ALLOWED_TYPES.includes(file.type)) {
        throw new Error(`Unsupported file type: ${file.name}`);
      }

      if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
        throw new Error(`Invalid file size: ${file.name}`);
      }

      const extension = file.name.split(".").pop()?.toLowerCase();

      if (!extension || !["pdf", "jpg", "jpeg", "png"].includes(extension)) {
        throw new Error(`Invalid file extension: ${file.name}`);
      }

      const storedName = `${randomUUID()}.${extension}`;
      const storagePath = `uploads/${jobId}/${storedName}`;

      const fileBuffer = Buffer.from(await file.arrayBuffer());

      const { error } = await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .upload(storagePath, fileBuffer, {
          contentType: file.type,
          upsert: false,
        });

      if (error) throw error;

      uploadedPaths.push(storagePath);

      jobFiles.push({
        originalName: file.name,
        storedName,
        storagePath,
        size: file.size,
        type: file.type,
      });
    }

    const job = {
      jobId,
      status: "queued",
      paymentStatus: "pending",
      amountPaise: null,
      colorMode,
      totalFiles: jobFiles.length,
      completedFiles: 0,
      files: jobFiles,
      createdAt: new Date().toISOString(),
      message: "Files uploaded. Waiting for shop printer.",
    };

    const { error: jobError } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(
        `jobs/${jobId}.json`,
        Buffer.from(JSON.stringify(job)),
        {
          contentType: "application/json",
          upsert: false,
        }
      );

    if (jobError) throw jobError;

    return NextResponse.json({
      success: true,
      jobId,
      colorMode,
      files: jobFiles,
      message: "Files uploaded successfully.",
    });
  } catch (error) {
    if (uploadedPaths.length > 0) {
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .remove(uploadedPaths);
    }

    console.error("Cloud upload error:", error);

    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error
          ? error.message
          : "Upload failed.",
      },
      { status: 500 }
    );
  }
}
