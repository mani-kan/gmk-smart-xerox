
import { NextResponse } from "next/server";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const ALLOWED_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const jobId = String(body.jobId || "");
    const fileName = String(body.fileName || "");
    const fileType = String(body.fileType || "");
    const fileSize = Number(body.fileSize || 0);

    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return NextResponse.json(
        { success: false, message: "Invalid job ID." },
        { status: 400 }
      );
    }

    const extension = fileName.split(".").pop()?.toLowerCase();

    if (
      !extension ||
      ALLOWED_TYPES[extension] !== fileType
    ) {
      return NextResponse.json(
        { success: false, message: "Unsupported file type." },
        { status: 400 }
      );
    }

    if (
      !Number.isFinite(fileSize) ||
      fileSize <= 0 ||
      fileSize > 50 * 1024 * 1024
    ) {
      return NextResponse.json(
        { success: false, message: "File must be under 50 MB." },
        { status: 400 }
      );
    }

    const storedName = `${crypto.randomUUID()}.${extension}`;
    const storagePath = `uploads/${jobId}/${storedName}`;

    const { data, error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .createSignedUploadUrl(storagePath);

    if (error) throw error;

    return NextResponse.json({
  success: true,
  jobId,
  storedName,
  storagePath,
  token: data.token,
  uploadUrl: data.signedUrl,
});
  } catch (error) {
    console.error("Signed upload error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to prepare cloud upload." },
      { status: 500 }
    );
  }
}
