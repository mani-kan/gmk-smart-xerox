
"use client";

import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import { PDFDocument } from "pdf-lib";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

const A4_WIDTH = 2480;
const A4_HEIGHT = 3508;
const MAX_FILE_SIZE = 50 * 1024 * 1024;

type SelectedFile = {
  file: File;
  url: string;
};

type UploadedFile = {
  storedName: string;
  storagePath: string;
  originalName: string;
  size: number;
  type: string;
};

type PrintJob = {
  jobId: string;
  status: string;
  paymentStatus: string;
  amountPaise: number | null;
  printerName: string;
  totalFiles: number;
  completedFiles: number;
  message: string;
  paymentMethod?: string;
};

export default function CustomerUploadPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [pdfDocument, setPdfDocument] = useState<any>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(0);

  const [customPages, setCustomPages] = useState("");

  const [colorMode, setColorMode] = useState<"color" | "bw">("color");
  const [orientation, setOrientation] = useState<
    "portrait" | "landscape"
  >("portrait");
  const [copies, setCopies] = useState(1);

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [job, setJob] = useState<PrintJob | null>(null);

  const isPdf =
    files.length > 0 &&
    files[0].file.type === "application/pdf";

  const images = files.filter((item) =>
    item.file.type.startsWith("image/")
  );

  useEffect(() => {
    return () => {
      files.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, [files]);

  function clearPdfPreview() {
    setPdfDocument(null);
    setPdfPage(1);
    setPdfPageCount(0);
    setCustomPages("");
  }

  function handleFiles(selected: FileList | null) {
    if (!selected) return;

    const selectedFiles = Array.from(selected);

    if (!selectedFiles.length) return;

    if (selectedFiles.length > 10) {
      setMessage("Maximum 10 files allowed.");
      return;
    }

    if (
      selectedFiles.some(
        (file) => file.size === 0 || file.size > MAX_FILE_SIZE
      )
    ) {
      setMessage("Each file must be under 50 MB.");
      return;
    }

    const hasPdf = selectedFiles.some(
      (file) => file.type === "application/pdf"
    );

    const hasImage = selectedFiles.some(
      (file) => file.type.startsWith("image/")
    );

    if (hasPdf && hasImage) {
      setMessage("PDF and images separate ga select cheyyandi.");
      return;
    }

    if (
      selectedFiles.some(
        (file) =>
          ![
            "application/pdf",
            "image/jpeg",
            "image/png",
          ].includes(file.type)
      )
    ) {
      setMessage("Only PDF, JPG and PNG files allowed.");
      return;
    }

    if (hasImage && selectedFiles.length > 2) {
      setMessage("Maximum 2 images select cheyyandi.");
      return;
    }

    files.forEach((item) => URL.revokeObjectURL(item.url));

    const nextFiles = selectedFiles.map((file) => ({
      file,
      url: URL.createObjectURL(file),
    }));

    setFiles(nextFiles);
    clearPdfPreview();
    setJob(null);
    setMessage("");

    if (hasPdf) {
      loadPdf(selectedFiles[0]);
    }
  }

  function removeFile(index: number) {
    const removed = files[index];

    if (removed) {
      URL.revokeObjectURL(removed.url);
    }

    const remaining = files.filter((_, i) => i !== index);

    setFiles(remaining);
    setJob(null);
    setMessage("");

    if (
      removed?.file.type === "application/pdf" ||
      remaining.length === 0
    ) {
      clearPdfPreview();
    }
  }

  async function loadPdf(file: File) {
    try {
      const buffer = await file.arrayBuffer();

      const pdf = await pdfjsLib.getDocument({
        data: new Uint8Array(buffer),
      }).promise;

      setPdfDocument(pdf);
      setPdfPageCount(pdf.numPages);
      setPdfPage(1);
    } catch (error) {
      console.error(error);
      setMessage("PDF preview failed. Please select another PDF.");
    }
  }

  useEffect(() => {
    if (!pdfDocument || !canvasRef.current) return;

    let cancelled = false;
    let renderTask: any;

    async function renderPdf() {
      try {
        const page = await pdfDocument.getPage(pdfPage);

        if (cancelled) return;

        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");

        if (!canvas || !context) return;

        const viewport = page.getViewport({ scale: 1.5 });

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        renderTask = page.render({
          canvasContext: context,
          viewport,
        });

        await renderTask.promise;
      } catch (error: any) {
        if (error?.name !== "RenderingCancelledException") {
          console.error(error);
        }
      }
    }

    renderPdf();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDocument, pdfPage]);

  function parsePageSelection(
    input: string,
    totalPages: number
  ): number[] {
    if (!input.trim()) {
      return Array.from(
        { length: totalPages },
        (_, index) => index + 1
      );
    }

    const pages = new Set<number>();
    const parts = input.split(",");

    for (const rawPart of parts) {
      const part = rawPart.trim();

      if (!part) {
        throw new Error("Invalid page selection.");
      }

      if (/^\d+$/.test(part)) {
        const page = Number(part);

        if (page < 1 || page > totalPages) {
          throw new Error(
            `Page ${page} does not exist. PDF has ${totalPages} pages.`
          );
        }

        pages.add(page);
        continue;
      }

      const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);

      if (!rangeMatch) {
        throw new Error(
          'Invalid page format. Example: 1,3,5-8'
        );
      }

      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);

      if (
        start < 1 ||
        end > totalPages ||
        start > end
      ) {
        throw new Error(
          `Invalid page range: ${part}. PDF has ${totalPages} pages.`
        );
      }

      for (let page = start; page <= end; page++) {
        pages.add(page);
      }
    }

    if (pages.size === 0) {
      throw new Error("Select at least one PDF page.");
    }

    return Array.from(pages).sort((a, b) => a - b);
  }

  async function preparePdfFile(file: File): Promise<File> {
    const originalBytes = await file.arrayBuffer();

    const sourcePdf = await PDFDocument.load(originalBytes);

    const selectedPages = parsePageSelection(
      customPages,
      sourcePdf.getPageCount()
    );

    const outputPdf = await PDFDocument.create();

    const copiedPages = await outputPdf.copyPages(
      sourcePdf,
      selectedPages.map((page) => page - 1)
    );

    copiedPages.forEach((page) => outputPdf.addPage(page));

    const outputBytes = await outputPdf.save();

    const safeBytes = new Uint8Array(outputBytes);

    return new File(
      [safeBytes],
      file.name.replace(/\.pdf$/i, "") + "-selected.pdf",
      { type: "application/pdf" }
    );
  }

  async function createA4Image(): Promise<Blob> {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Canvas unavailable.");
    }

    const landscape = orientation === "landscape";
    const width = landscape ? A4_HEIGHT : A4_WIDTH;
    const height = landscape ? A4_WIDTH : A4_HEIGHT;

    canvas.width = width;
    canvas.height = height;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);

    const margin = 100;
    const gap = 100;

    for (let i = 0; i < images.length; i++) {
      const bitmap = await createImageBitmap(images[i].file);

      const boxWidth =
        images.length === 1
          ? width - margin * 2
          : (width - margin * 2 - gap) / 2;

      const boxHeight = height - margin * 2;

      const x =
        images.length === 1
          ? margin
          : margin + i * (boxWidth + gap);

      const scale = Math.min(
        boxWidth / bitmap.width,
        boxHeight / bitmap.height
      );

      const imageWidth = bitmap.width * scale;
      const imageHeight = bitmap.height * scale;

      context.save();

      context.filter =
        colorMode === "bw" ? "grayscale(100%)" : "none";

      // TOP ALIGNMENT: both images start at the same top position.
      context.drawImage(
        bitmap,
        x + (boxWidth - imageWidth) / 2,
        margin,
        imageWidth,
        imageHeight
      );

      context.restore();
      bitmap.close();
    }

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("A4 image creation failed."));
        },
        "image/jpeg",
        0.95
      );
    });
  }

  async function prepareFiles(): Promise<File[]> {
    if (isPdf) {
      return [await preparePdfFile(files[0].file)];
    }

    const blob = await createA4Image();

    return [
      new File(
        [blob],
        `A4-Print-${Date.now()}.jpg`,
        { type: "image/jpeg" }
      ),
    ];
  }

  async function uploadToCloud(
    file: File,
    jobId: string
  ): Promise<UploadedFile> {
    const signResponse = await fetch("/api/upload/sign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jobId,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
      }),
    });

    const signed = await signResponse.json();

    if (!signResponse.ok || !signed.success || !signed.uploadUrl) {
      throw new Error(
        signed.message || "Unable to prepare cloud upload."
      );
    }

    const uploadResponse = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": file.type,
      },
      body: file,
    });

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      console.error("Storage upload error:", errorText);

      throw new Error(`Upload failed for ${file.name}.`);
    }

    return {
      storedName: signed.storedName,
      storagePath: signed.storagePath,
      originalName: file.name,
      size: file.size,
      type: file.type,
    };
  }

  async function startPrint() {
    if (!files.length) {
      setMessage("Please select documents first.");
      return;
    }

    if (job) {
      setMessage("This document already has a print job.");
      return;
    }

    setLoading(true);
    setMessage("Preparing your documents...");

    try {
      const jobId = crypto.randomUUID();

      const filesToUpload = await prepareFiles();
      const uploadedFiles: UploadedFile[] = [];

      for (let i = 0; i < filesToUpload.length; i++) {
        setMessage(
          `Uploading document ${i + 1} of ${filesToUpload.length}...`
        );

        const uploaded = await uploadToCloud(
          filesToUpload[i],
          jobId
        );

        uploadedFiles.push(uploaded);
      }

      setMessage("Creating your print job...");

      const completeResponse = await fetch("/api/upload/complete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jobId,
          files: uploadedFiles,
          colorMode,
          orientation,
          copies,
        }),
      });

      const result = await completeResponse.json();

      if (!completeResponse.ok || !result.success || !result.job) {
        throw new Error(
          result.message || "Unable to create print job."
        );
      }

      setJob(result.job);

      setMessage(
        "Documents uploaded successfully. Waiting for shop printer."
      );
    } catch (error) {
      console.error(error);

      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to upload documents."
      );
    } finally {
      setLoading(false);
    }
  }

  const amount =
    job?.amountPaise != null
      ? (job.amountPaise / 100).toFixed(2)
      : null;

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">
            GMK SMART XEROX
          </h1>
          <p className="text-sm text-slate-500">
            Upload, Preview & Print
          </p>
        </header>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-5">
            <div className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="font-semibold">Select Documents</h2>

              <label className="mt-4 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-blue-300 p-8 text-center hover:bg-blue-50">
                <span className="font-semibold text-blue-600">
                  Choose PDF or Photos
                </span>

                <span className="mt-2 text-sm text-slate-500">
                  PDF, JPG, PNG · Maximum 50 MB each
                </span>

                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  multiple
                  className="hidden"
                  disabled={loading || !!job}
                  onChange={(event) => {
                    handleFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
              </label>

              {files.map((item, index) => (
                <div
                  key={`${item.file.name}-${index}`}
                  className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {item.file.name}
                    </p>

                    <p className="text-xs text-slate-500">
                      {(item.file.size / 1024 / 1024).toFixed(1)} MB
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeFile(index)}
                    disabled={loading || !!job}
                    className="shrink-0 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              ))}

              {isPdf && (
                <div className="mt-5 rounded-xl border p-4">
                  <label className="block text-sm font-semibold">
                    Custom PDF Pages
                  </label>

                  <input
                    type="text"
                    value={customPages}
                    disabled={loading || !!job}
                    onChange={(event) =>
                      setCustomPages(event.target.value)
                    }
                    placeholder="Example: 1,3,5-8"
                    className="mt-2 w-full rounded-xl border p-3"
                  />

                  <p className="mt-2 text-xs text-slate-500">
                    Leave empty to print all pages. PDF has{" "}
                    {pdfPageCount} pages.
                  </p>

                  <p className="mt-1 text-xs text-slate-500">
                    Example: 1,3,5-8 selects pages 1, 3, 5, 6, 7 and 8.
                  </p>
                </div>
              )}
            </div>

            {files.length > 0 && (
              <div className="rounded-2xl bg-white p-5 shadow-sm">
                <h2 className="font-semibold">Print Options</h2>

                <label className="mt-4 block text-sm font-medium">
                  Paper Size
                </label>

                <input
                  value="A4"
                  readOnly
                  className="mt-2 w-full rounded-xl border bg-slate-50 p-3"
                />

                <label className="mt-4 block text-sm font-medium">
                  Orientation
                </label>

                <div className="mt-2 grid grid-cols-2 gap-3">
                  <button
                    disabled={!!job || loading}
                    onClick={() => setOrientation("portrait")}
                    className={`rounded-xl border p-3 ${
                      orientation === "portrait"
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : ""
                    }`}
                  >
                    Portrait
                  </button>

                  <button
                    disabled={!!job || loading}
                    onClick={() => setOrientation("landscape")}
                    className={`rounded-xl border p-3 ${
                      orientation === "landscape"
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : ""
                    }`}
                  >
                    Landscape
                  </button>
                </div>

                <label className="mt-4 block text-sm font-medium">
                  Color Mode
                </label>

                <div className="mt-2 grid grid-cols-2 gap-3">
                  <button
                    disabled={!!job || loading}
                    onClick={() => setColorMode("color")}
                    className={`rounded-xl border p-3 ${
                      colorMode === "color"
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : ""
                    }`}
                  >
                    Color
                  </button>

                  <button
                    disabled={!!job || loading}
                    onClick={() => setColorMode("bw")}
                    className={`rounded-xl border p-3 ${
                      colorMode === "bw"
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : ""
                    }`}
                  >
                    Black & White
                  </button>
                </div>

                <label className="mt-4 block text-sm font-medium">
                  Copies
                </label>

                <input
                  type="number"
                  min="1"
                  max="100"
                  value={copies}
                  disabled={!!job || loading}
                  onChange={(event) =>
                    setCopies(
                      Math.max(
                        1,
                        Math.min(100, Number(event.target.value) || 1)
                      )
                    )
                  }
                  className="mt-2 w-full rounded-xl border p-3"
                />

                <button
                  onClick={startPrint}
                  disabled={loading || !!job || !files.length}
                  className="mt-5 w-full rounded-xl bg-blue-600 p-4 font-semibold text-white disabled:opacity-50"
                >
                  {loading ? "Please wait..." : "Upload & Print"}
                </button>
              </div>
            )}
          </section>

          <section className="h-fit rounded-2xl bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">Document Preview</h2>

              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs">
                A4 · {orientation}
              </span>
            </div>

            {isPdf && pdfDocument ? (
              <>
                <canvas
                  ref={canvasRef}
                  className="h-auto w-full border bg-white shadow-sm"
                />

                <div className="mt-4 flex items-center justify-between">
                  <button
                    disabled={pdfPage <= 1}
                    onClick={() =>
                      setPdfPage((page) => page - 1)
                    }
                    className="rounded-lg border px-4 py-2 disabled:opacity-40"
                  >
                    Previous
                  </button>

                  <span className="text-sm">
                    Page {pdfPage} / {pdfPageCount}
                  </span>

                  <button
                    disabled={pdfPage >= pdfPageCount}
                    onClick={() =>
                      setPdfPage((page) => page + 1)
                    }
                    className="rounded-lg border px-4 py-2 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </>
            ) : images.length > 0 ? (
              <ImagePreview
                images={images}
                colorMode={colorMode}
                orientation={orientation}
              />
            ) : (
              <div className="flex min-h-80 items-center justify-center rounded-xl border-2 border-dashed border-slate-200 text-sm text-slate-400">
                Select PDF or images to preview.
              </div>
            )}

            <p className="mt-4 text-xs text-slate-500">
              Images start from the top of the A4 page.
              Two images are arranged side by side.
            </p>
          </section>
        </div>

        {job && (
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="text-lg font-bold">
              Print & Payment Status
            </h2>

            <div className="mt-4 space-y-3">
              <div className="flex justify-between gap-3 text-sm">
                <span className="text-slate-500">Job ID</span>
                <span className="break-all font-medium">
                  {job.jobId}
                </span>
              </div>

              <div className="flex justify-between gap-3 text-sm">
                <span className="text-slate-500">Print status</span>
                <span className="font-semibold">{job.status}</span>
              </div>

              <div className="flex justify-between gap-3 text-sm">
                <span className="text-slate-500">Payment status</span>
                <span className="font-semibold">
                  {job.paymentStatus}
                </span>
              </div>

              {amount && (
                <div className="rounded-xl bg-blue-50 p-4">
                  <p className="text-sm text-blue-700">
                    Amount to pay
                  </p>

                  <p className="text-3xl font-bold text-blue-900">
                    ₹{amount}
                  </p>

                  <p className="mt-1 text-xs text-blue-700">
                    {job.paymentMethod
                      ? `Payment method: ${job.paymentMethod}`
                      : "Please pay at the shop counter."}
                  </p>
                </div>
              )}

              <p className="text-sm text-slate-600">
                {job.message}
              </p>
            </div>
          </section>
        )}

        {message && (
          <div className="rounded-xl bg-white p-4 text-center text-sm text-slate-700 shadow-sm">
            {message}
          </div>
        )}

        <footer className="text-center text-xs text-slate-400">
          GMK TechGen IT Solutions
        </footer>
      </div>
    </main>
  );
}

function ImagePreview({
  images,
  colorMode,
  orientation,
}: {
  images: SelectedFile[];
  colorMode: "color" | "bw";
  orientation: "portrait" | "landscape";
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function draw() {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");

      if (!canvas || !ctx) return;

      const landscape = orientation === "landscape";
      const width = landscape ? A4_HEIGHT : A4_WIDTH;
      const height = landscape ? A4_WIDTH : A4_HEIGHT;

      canvas.width = width;
      canvas.height = height;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      const margin = 100;
      const gap = 100;

      for (let i = 0; i < images.length; i++) {
        const bitmap = await createImageBitmap(images[i].file);

        if (cancelled) {
          bitmap.close();
          return;
        }

        const boxWidth =
          images.length === 1
            ? width - margin * 2
            : (width - margin * 2 - gap) / 2;

        const boxHeight = height - margin * 2;

        const x =
          images.length === 1
            ? margin
            : margin + i * (boxWidth + gap);

        const scale = Math.min(
          boxWidth / bitmap.width,
          boxHeight / bitmap.height
        );

        const imageWidth = bitmap.width * scale;
        const imageHeight = bitmap.height * scale;

        ctx.save();

        ctx.filter =
          colorMode === "bw" ? "grayscale(100%)" : "none";

        // Both images use the same top coordinate.
        ctx.drawImage(
          bitmap,
          x + (boxWidth - imageWidth) / 2,
          margin,
          imageWidth,
          imageHeight
        );

        ctx.restore();
        bitmap.close();
      }
    }

    draw();

    return () => {
      cancelled = true;
    };
  }, [images, colorMode, orientation]);

  return (
    <div className="rounded-lg bg-slate-200 p-2">
      <canvas
        ref={canvasRef}
        className="h-auto w-full bg-white shadow-md"
      />
    </div>
  );
}
