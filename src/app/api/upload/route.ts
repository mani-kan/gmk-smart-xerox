
import { NextResponse } from "next/server";
import { mkdir, writeFile, unlink } from "fs/promises";
import path from "path";
import crypto from "crypto";

const MAX_FILE_SIZE = 50 * 1024 * 1024;

const ALLOWED_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

export async function POST(request: Request) {
  const savedFilePaths: string[] = [];

  try {
    const formData = await request.formData();

    const files = formData
      .getAll("files")
      .filter((item): item is File => item instanceof File);

    const colorMode =
      formData.get("colorMode") === "bw" ? "bw" : "color";

    if (!files.length) {
      return NextResponse.json(
        { success: false, message: "Select files first." },
        { status: 400 }
      );
    }

    if (files.length > 10) {
      return NextResponse.json(
        { success: false, message: "Maximum 10 files allowed." },
        { status: 400 }
      );
    }

    // Same folder used by Electron main.cjs
    const uploadDir = path.resolve(
      process.env.GMK_UPLOAD_DIR ||
        path.join(process.cwd(), "storage", "customer-uploads")
    );

    await mkdir(uploadDir, { recursive: true });

    const jobId = crypto.randomUUID();
    const uploadedFiles = [];

    for (const file of files) {
      if (!ALLOWED_TYPES.includes(file.type)) {
        throw new Error(
          `Unsupported file type: ${file.name}`
        );
      }

      if (file.size === 0 || file.size > MAX_FILE_SIZE) {
        throw new Error(
          `File size limit exceeded: ${file.name}`
        );
      }

      const extension = path.extname(file.name).toLowerCase();

      const storedName =
        `${crypto.randomUUID()}${extension}`;

      const filePath = path.resolve(uploadDir, storedName);

      if (path.dirname(filePath) !== uploadDir) {
        throw new Error("Invalid upload path.");
      }

      const buffer = Buffer.from(await file.arrayBuffer());

      await writeFile(filePath, buffer, { flag: "wx" });

      savedFilePaths.push(filePath);

      uploadedFiles.push({
        originalName: path.basename(file.name),
        storedName,
        size: file.size,
        type: file.type,
      });
    }

    return NextResponse.json({
      success: true,
      jobId,
      colorMode,
      files: uploadedFiles,
      message: "Files uploaded successfully.",
    });

  } catch (error) {
    // Remove partially uploaded files if upload fails.
    await Promise.all(
      savedFilePaths.map(async (filePath) => {
        try {
          await unlink(filePath);
        } catch (cleanupError) {
          console.error("Upload cleanup failed:", cleanupError);
        }
      })
    );

    console.error("Upload error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Upload failed.",
      },
      { status: 500 }
    );
  }
}
