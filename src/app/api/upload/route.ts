
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_TOTAL_SIZE = 50 * 1024 * 1024;
const MAX_FILES = 10;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

function getFileExtension(type: string) {
  switch (type) {
    case "application/pdf":
      return "pdf";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    default:
      return null;
  }
}

function validateFileContent(
  buffer: Buffer,
  type: string
): boolean {
  if (type === "application/pdf") {
    return buffer.subarray(0, 5).toString() === "%PDF-";
  }

  if (type === "image/jpeg") {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }

  if (type === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([
          0x89, 0x50, 0x4e, 0x47,
          0x0d, 0x0a, 0x1a, 0x0a,
        ])
      )
    );
  }

  return false;
}

export async function POST(request: Request) {
  const uploadedPaths: string[] = [];

  try {
    const url = new URL(request.url);
    const shopId = url.searchParams.get("shop")?.trim();

    if (!shopId || !UUID_REGEX.test(shopId)) {
      return jsonError("Invalid Shop ID.", 400);
    }

    
    // Verify shop configuration and subscription.
    const { data: shopFile, error: shopError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}.json`);

    if (shopError || !shopFile) {
      return jsonError("Shop not found.", 404);
    }

    let shop: {
      shopId?: string;
      active?: boolean;
      subscriptionExpiresAt?: string;
    };

    try {
      shop = JSON.parse(await shopFile.text());
    } catch {
      return jsonError("Invalid shop configuration.", 500);
    }

    if (shop.shopId !== shopId || shop.active !== true) {
      return jsonError("Shop is inactive or suspended.", 403);
    }

    const expiryTime = shop.subscriptionExpiresAt
      ? new Date(shop.subscriptionExpiresAt).getTime()
      : 0;

    if (!Number.isFinite(expiryTime) || expiryTime <= Date.now()) {
      return jsonError(
        "Shop subscription expired. Please contact the shop owner.",
        403
      );
    }


    // Read upload form.
    const formData = await request.formData();

    // Validate selected printer against this shop's synced printers.
    const printerName = String(
      formData.get("printerName") || ""
    ).trim();

    if (!printerName || printerName.length > 300) {
      return jsonError("Please select a printer.", 400);
    }

    const { data: printerFile, error: printerError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}/printers.json`);

    if (printerError || !printerFile) {
      return jsonError(
        "Shop printers are not available. Please contact the shop.",
        409
      );
    }

    let printerData: {
      shopId?: string;
      printers?: {
        name: string;
        displayName: string;
        isDefault?: boolean;
      }[];
    };

    try {
      printerData = JSON.parse(await printerFile.text());
    } catch {
      return jsonError(
        "Invalid shop printer configuration.",
        500
      );
    }

    if (
      printerData.shopId !== shopId ||
      !Array.isArray(printerData.printers)
    ) {
      return jsonError("Invalid shop printer list.", 500);
    }

    const selectedPrinter = printerData.printers.find(
      (printer) =>
        printer &&
        typeof printer.name === "string" &&
        printer.name === printerName
    );

    if (!selectedPrinter) {
      return jsonError(
        "Selected printer is not available at this shop.",
        400
      );
    }

    // Validate uploaded files.
    const files = formData.getAll("files").filter(
      (item): item is File => item instanceof File
    );

    if (files.length === 0 || files.length > MAX_FILES) {
      return jsonError("Upload 1 to 10 files.", 400);
    }

    const totalSize = files.reduce(
      (sum, file) => sum + file.size,
      0
    );

    if (totalSize > MAX_TOTAL_SIZE) {
      return jsonError(
        "Total upload size cannot exceed 50 MB.",
        400
      );
    }

    // Validate print settings.
    const colorMode =
      formData.get("colorMode") === "bw"
        ? "bw"
        : "color";

    const orientationValue = formData.get("orientation");

    const orientation =
      orientationValue === "landscape"
        ? "landscape"
        : "portrait";

    const copiesValue = Number(
      formData.get("copies") ?? 1
    );

    if (
      !Number.isInteger(copiesValue) ||
      copiesValue < 1 ||
      copiesValue > 100
    ) {
      return jsonError(
        "Copies must be between 1 and 100.",
        400
      );
    }

    const pagesPerSheetValue = Number(
      formData.get("pagesPerSheet") ?? 1
    );

    const allowedPagesPerSheet = [1, 2, 4, 6, 8, 16];

    if (!allowedPagesPerSheet.includes(pagesPerSheetValue)) {
      return jsonError("Invalid pages per sheet.", 400);
    }

    const jobId = randomUUID();

    // Validate all files before uploading any file.
    const preparedFiles: {
      originalName: string;
      extension: string;
      type: string;
      size: number;
      buffer: Buffer;
    }[] = [];

    for (const file of files) {
      const extension = getFileExtension(file.type);

      if (!extension) {
        return jsonError(
          `Unsupported file type: ${file.name}`,
          400
        );
      }

      if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
        return jsonError(
          `Invalid file size: ${file.name}`,
          400
        );
      }

      const buffer = Buffer.from(
        await file.arrayBuffer()
      );

      if (!validateFileContent(buffer, file.type)) {
        return jsonError(
          `Invalid file content: ${file.name}`,
          400
        );
      }

      const originalName =
        file.name
          .replace(/[\\/]/g, "_")
          .replace(/[\x00-\x1f\x7f]/g, "")
          .slice(0, 200) || "document";

      preparedFiles.push({
        originalName,
        extension,
        type: file.type,
        size: file.size,
        buffer,
      });
    }

    // Upload files to permanent Cloud Storage.
    const jobFiles: {
      originalName: string;
      storedName: string;
      storagePath: string;
      size: number;
      type: string;
    }[] = [];

    for (const item of preparedFiles) {
      const storedName =
        `${randomUUID()}.${item.extension}`;

      const storagePath =
        `shops/${shopId}/uploads/${jobId}/${storedName}`;

      const { error } = await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .upload(storagePath, item.buffer, {
          contentType: item.type,
          upsert: false,
        });

      if (error) throw error;

      uploadedPaths.push(storagePath);

      jobFiles.push({
        originalName: item.originalName,
        storedName,
        storagePath,
        size: item.size,
        type: item.type,
      });
    }

    // Create persistent Cloud Job.
    const now = Date.now();

    const createdAt = new Date(now).toISOString();

    const job = {
      jobId,
      shopId,

      // IMPORTANT:
      // Customer upload never starts printing.
      // Shop owner must accept the job first.
      status: "pending",

      // Exact selected Windows printer name.
      printerName: selectedPrinter.name,

      printerDisplayName:
        selectedPrinter.displayName ||
        selectedPrinter.name,

      // Print settings.
      colorMode,
      orientation,
      copies: copiesValue,
      pagesPerSheet: pagesPerSheetValue,

      totalFiles: jobFiles.length,
      completedFiles: 0,
      files: jobFiles,

      createdAt,
      updatedAt: createdAt,

      // File expiry metadata.
      // Actual deletion requires a separate cleanup process.
      expiresAt: new Date(
        now + 24 * 60 * 60 * 1000
      ).toISOString(),

      message: "Waiting for shop owner approval.",
    };

    // Save the job JSON in Cloud Storage.
    const jobPath =
      `shops/${shopId}/jobs/${jobId}.json`;

    const { error: jobError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .upload(
          jobPath,
          Buffer.from(JSON.stringify(job)),
          {
            contentType: "application/json",
            upsert: false,
          }
        );

    if (jobError) throw jobError;

    uploadedPaths.push(jobPath);

    // Return success only after files AND job are saved.
    return NextResponse.json({
      success: true,
      jobId,
      shopId,
      status: "pending",
      totalFiles: jobFiles.length,
      message: "Upload successful. Waiting for shop approval.",
    });

  } catch (error) {
    // Roll back uploaded files if job creation fails.
    if (uploadedPaths.length > 0) {
      const { error: cleanupError } =
        await supabaseAdmin.storage
          .from(SUPABASE_BUCKET)
          .remove(uploadedPaths);

      if (cleanupError) {
        console.error(
          "Upload cleanup error:",
          cleanupError
        );
      }
    }

    console.error("Upload error:", error);

    return jsonError(
      "Upload failed. Please try again.",
      500
    );
  }
}
