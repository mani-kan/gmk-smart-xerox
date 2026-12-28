
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Cropper, { Area } from "react-easy-crop";
import * as pdfjsLib from "pdfjs-dist";
import { PDFDocument } from "pdf-lib";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

const A4_WIDTH = 2480;
const A4_HEIGHT = 3508;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_FILES = 10;

type SelectedFile = {
  file: File;
  url: string;
};

type ImageLayout = "fit" | "fill" | "original" | "custom";

type ShopPrinter = {
  name: string;
  displayName: string;
  isDefault?: boolean;
};

type ImageRenderOptions = {
  images: SelectedFile[];
  colorMode: "color" | "bw";
  orientation: "portrait" | "landscape";
  imageLayout: ImageLayout;
  customWidthMm: number;
  customHeightMm: number;
  maintainAspectRatio: boolean;
  outputScale?: number;
};

type PrintJob = {
  jobId: string;
  status: string;
  printerName?: string;
  totalFiles: number;
  completedFiles: number;
  message: string;
  updatedAt?: string | null;
};

function getStatusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: "Waiting for shop approval",
    queued: "Waiting in queue",
    downloading: "Preparing documents",
    printing: "Printing",
    completed: "Completed",
    failed: "Print failed",
    cancelled: "Cancelled",
  };

  return labels[status] || status;
}

function getStatusColor(status: string) {
  if (status === "failed" || status === "cancelled") {
    return "bg-red-100 text-red-700";
  }

  if (status === "completed") {
    return "bg-green-100 text-green-700";
  }

  if (
    status === "printing" ||
    status === "downloading"
  ) {
    return "bg-blue-100 text-blue-700";
  }

  return "bg-slate-100 text-slate-700";
}

function createImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();

    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Unable to load image."));
    image.src = url;
  });
}

function getRotatedSize(
  width: number,
  height: number,
  rotation: number
) {
  const radians = (rotation * Math.PI) / 180;

  return {
    width:
      Math.abs(Math.cos(radians) * width) +
      Math.abs(Math.sin(radians) * height),
    height:
      Math.abs(Math.sin(radians) * width) +
      Math.abs(Math.cos(radians) * height),
  };
}

async function renderA4Canvas({
  images,
  colorMode,
  orientation,
  imageLayout,
  customWidthMm,
  customHeightMm,
  maintainAspectRatio,
  outputScale = 1,
}: ImageRenderOptions): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");

  const context = canvas.getContext("2d", {
    alpha: false,
  });

  if (!context) {
    throw new Error("Canvas unavailable.");
  }

  const landscape = orientation === "landscape";

  const width = Math.round(
    (landscape ? A4_HEIGHT : A4_WIDTH) * outputScale
  );

  const height = Math.round(
    (landscape ? A4_WIDTH : A4_HEIGHT) * outputScale
  );

  canvas.width = width;
  canvas.height = height;

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);

  const margin = 100 * outputScale;
  const gap = 100 * outputScale;

  for (let index = 0; index < images.length; index++) {
    const bitmap = await createImageBitmap(images[index].file);

    try {
      let drawX = 0;
      let drawY = 0;
      let drawWidth = bitmap.width;
      let drawHeight = bitmap.height;

      if (images.length > 1) {
        const boxWidth = (width - margin * 2 - gap) / 2;
        const boxHeight = height - margin * 2;
        const boxX = margin + index * (boxWidth + gap);

        const scale = Math.min(
          boxWidth / bitmap.width,
          boxHeight / bitmap.height
        );

        drawWidth = bitmap.width * scale;
        drawHeight = bitmap.height * scale;
        drawX = boxX + (boxWidth - drawWidth) / 2;
        drawY = margin;
      } else {
        const availableWidth = width - margin * 2;
        const availableHeight = height - margin * 2;

        if (imageLayout === "fit") {
          const scale = Math.min(
            availableWidth / bitmap.width,
            availableHeight / bitmap.height
          );

          drawWidth = bitmap.width * scale;
          drawHeight = bitmap.height * scale;
        } else if (imageLayout === "fill") {
          const scale = Math.max(
            width / bitmap.width,
            height / bitmap.height
          );

          drawWidth = bitmap.width * scale;
          drawHeight = bitmap.height * scale;
        } else if (imageLayout === "original") {
          drawWidth = bitmap.width;
          drawHeight = bitmap.height;
        } else {
          const pxPerMm = (A4_WIDTH / 210) * outputScale;

          const requestedWidth = Math.max(1, customWidthMm) * pxPerMm;
          const requestedHeight = Math.max(1, customHeightMm) * pxPerMm;

          if (maintainAspectRatio) {
            const scale = Math.min(
              requestedWidth / bitmap.width,
              requestedHeight / bitmap.height
            );

            drawWidth = bitmap.width * scale;
            drawHeight = bitmap.height * scale;
          } else {
            drawWidth = requestedWidth;
            drawHeight = requestedHeight;
          }
        }

        drawX = (width - drawWidth) / 2;
        drawY = (height - drawHeight) / 2;
      }

      context.save();
      context.beginPath();
      context.rect(0, 0, width, height);
      context.clip();

      context.filter =
        colorMode === "bw" ? "grayscale(100%)" : "none";

      context.drawImage(
        bitmap,
        drawX,
        drawY,
        drawWidth,
        drawHeight
      );

      context.restore();
    } finally {
      bitmap.close();
    }
  }

  return canvas;
}

async function createCropPreview(
  file: File
): Promise<{ url: string; scale: number }> {
  const bitmap = await createImageBitmap(file);

  try {
    const maxDimension = 1200;

    const scale = Math.min(
      1,
      maxDimension / Math.max(bitmap.width, bitmap.height)
    );

    if (scale === 1) {
      return {
        url: URL.createObjectURL(file),
        scale: 1,
      };
    }

    const canvas = document.createElement("canvas");

    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));

    const context = canvas.getContext("2d", {
      alpha: false,
    });

    if (!context) {
      throw new Error("Image editor is unavailable.");
    }

    context.drawImage(
      bitmap,
      0,
      0,
      canvas.width,
      canvas.height
    );

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (value) => {
          if (value) resolve(value);
          else reject(new Error("Unable to prepare image."));
        },
        "image/jpeg",
        0.82
      );
    });

    canvas.width = 0;
    canvas.height = 0;

    return {
      url: URL.createObjectURL(blob),
      scale,
    };
  } finally {
    bitmap.close();
  }
}

async function getCroppedImage(
  imageUrl: string,
  cropPixels: Area,
  rotation: number
): Promise<Blob> {
  const image = await createImage(imageUrl);

  const rotatedSize = getRotatedSize(
    image.naturalWidth,
    image.naturalHeight,
    rotation
  );

  const rotatedCanvas = document.createElement("canvas");
  const rotatedContext = rotatedCanvas.getContext("2d");

  if (!rotatedContext) {
    throw new Error("Image editing is unavailable.");
  }

  rotatedCanvas.width = Math.ceil(rotatedSize.width);
  rotatedCanvas.height = Math.ceil(rotatedSize.height);

  rotatedContext.translate(
    rotatedCanvas.width / 2,
    rotatedCanvas.height / 2
  );

  rotatedContext.rotate((rotation * Math.PI) / 180);

  rotatedContext.drawImage(
    image,
    -image.naturalWidth / 2,
    -image.naturalHeight / 2
  );

  const outputCanvas = document.createElement("canvas");
  const outputContext = outputCanvas.getContext("2d");

  if (!outputContext) {
    rotatedCanvas.width = 0;
    rotatedCanvas.height = 0;
    throw new Error("Image editing is unavailable.");
  }

  outputCanvas.width = Math.max(1, Math.round(cropPixels.width));
  outputCanvas.height = Math.max(1, Math.round(cropPixels.height));

  outputContext.drawImage(
    rotatedCanvas,
    cropPixels.x,
    cropPixels.y,
    cropPixels.width,
    cropPixels.height,
    0,
    0,
    outputCanvas.width,
    outputCanvas.height
  );

  rotatedCanvas.width = 0;
  rotatedCanvas.height = 0;

  return new Promise((resolve, reject) => {
    outputCanvas.toBlob(
      (blob) => {
        outputCanvas.width = 0;
        outputCanvas.height = 0;

        if (blob) resolve(blob);
        else reject(new Error("Unable to crop image."));
      },
      "image/jpeg",
      0.95
    );
  });
}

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

  for (const rawPart of input.split(",")) {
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
      throw new Error("Invalid page format. Example: 1,3,5-8");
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

  if (!pages.size) {
    throw new Error("Select at least one PDF page.");
  }

  return Array.from(pages).sort((a, b) => a - b);
}

async function createPdfOutputBytes(
  file: File,
  selectedPagesText: string,
  countPerSheet: number,
  pageOrientation: "portrait" | "landscape"
): Promise<Uint8Array> {
  const originalBytes = await file.arrayBuffer();

  const sourcePdf = await PDFDocument.load(originalBytes);

  const selectedPages = parsePageSelection(
    selectedPagesText,
    sourcePdf.getPageCount()
  );

  const outputPdf = await PDFDocument.create();

  if (countPerSheet === 1) {
    const copiedPages = await outputPdf.copyPages(
      sourcePdf,
      selectedPages.map((page) => page - 1)
    );

    copiedPages.forEach((page) => outputPdf.addPage(page));

    return new Uint8Array(await outputPdf.save());
  }

  const embeddedPages = await outputPdf.embedPdf(
    new Uint8Array(originalBytes),
    selectedPages.map((page) => page - 1)
  );

  const sheetWidth =
    pageOrientation === "landscape" ? 841.89 : 595.28;

  const sheetHeight =
    pageOrientation === "landscape" ? 595.28 : 841.89;

  const layouts: Record<
    number,
    { portrait: [number, number]; landscape: [number, number] }
  > = {
    2: { portrait: [2, 1], landscape: [2, 1] },
    4: { portrait: [2, 2], landscape: [2, 2] },
    6: { portrait: [2, 3], landscape: [3, 2] },
    8: { portrait: [2, 4], landscape: [4, 2] },
    16: { portrait: [4, 4], landscape: [4, 4] },
  };

  const [columns, rows] = layouts[countPerSheet][pageOrientation];

  const margin = 18;
  const gap = 10;

  const cellWidth =
    (sheetWidth - margin * 2 - gap * (columns - 1)) / columns;

  const cellHeight =
    (sheetHeight - margin * 2 - gap * (rows - 1)) / rows;

  for (
    let offset = 0;
    offset < embeddedPages.length;
    offset += countPerSheet
  ) {
    const sheet = outputPdf.addPage([
      sheetWidth,
      sheetHeight,
    ]);

    const group = embeddedPages.slice(
      offset,
      offset + countPerSheet
    );

    group.forEach((embeddedPage, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);

      const scale = Math.min(
        cellWidth / embeddedPage.width,
        cellHeight / embeddedPage.height
      );

      const drawWidth = embeddedPage.width * scale;
      const drawHeight = embeddedPage.height * scale;

      const cellX = margin + column * (cellWidth + gap);

      const cellTop =
        sheetHeight - margin - row * (cellHeight + gap);

      const x = cellX + (cellWidth - drawWidth) / 2;

      const y =
        cellTop -
        cellHeight +
        (cellHeight - drawHeight) / 2;

      sheet.drawPage(embeddedPage, {
        x,
        y,
        width: drawWidth,
        height: drawHeight,
      });
    });
  }

  return new Uint8Array(await outputPdf.save());
}

function getShopId(): string {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  return params.get("shop")?.trim() || "";
}

export default function CustomerUploadPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [pdfDocument, setPdfDocument] = useState<any>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [originalPdfPageCount, setOriginalPdfPageCount] = useState(0);
  const [pagesPerSheet, setPagesPerSheet] = useState(1);
  const [pdfPreviewLoading, setPdfPreviewLoading] = useState(false);

  const [customPages, setCustomPages] = useState("");

  const [colorMode, setColorMode] = useState<"color" | "bw">("color");
  const [orientation, setOrientation] = useState<
    "portrait" | "landscape"
  >("portrait");

  const [copies, setCopies] = useState(1);

  const [imageLayout, setImageLayout] = useState<ImageLayout>("fit");
  const [customWidthMm, setCustomWidthMm] = useState(100);
  const [customHeightMm, setCustomHeightMm] = useState(100);
  const [maintainAspectRatio, setMaintainAspectRatio] = useState(true);

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [job, setJob] = useState<PrintJob | null>(null);

  const [printers, setPrinters] = useState<ShopPrinter[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState("");
  const [printersLoading, setPrintersLoading] = useState(true);
  const [printerError, setPrinterError] = useState("");

  const [cropIndex, setCropIndex] = useState<number | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [croppedAreaPixels, setCroppedAreaPixels] =
    useState<Area | null>(null);
  const [cropSaving, setCropSaving] = useState(false);
  const [cropImageUrl, setCropImageUrl] = useState<string | null>(null);
  const [cropScale, setCropScale] = useState(1);

  const isPdf =
    files.length > 0 &&
    files[0].file.type === "application/pdf";

  const images = files.filter((item) =>
    item.file.type.startsWith("image/")
  );

  const isTerminal =
    job?.status === "failed" ||
    job?.status === "completed" ||
    job?.status === "cancelled";

  const shopId = getShopId();

  const clearPdfPreview = useCallback(() => {
    setPdfDocument(null);
    setPdfPage(1);
    setPdfPageCount(0);
    setOriginalPdfPageCount(0);
    setPdfPreviewLoading(false);
    setCustomPages("");
  }, []);

  // Load printers registered for this shop.
  useEffect(() => {
    if (!shopId) {
      setPrinters([]);
      setSelectedPrinter("");
      setPrintersLoading(false);
      setPrinterError("Invalid shop QR code.");
      return;
    }

    const controller = new AbortController();

    async function loadPrinters() {
      setPrintersLoading(true);
      setPrinterError("");
      setPrinters([]);
      setSelectedPrinter("");

      try {
        const response = await fetch(
          `/api/shops/${encodeURIComponent(shopId)}/printers`,
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || "Unable to load shop printers."
          );
        }

        const availablePrinters: ShopPrinter[] =
          Array.isArray(result.printers)
            ? result.printers
                .filter(
                  (printer: any) =>
                    printer &&
                    typeof printer.name === "string" &&
                    printer.name.trim().length > 0
                )
                .map((printer: any) => ({
                  name: printer.name,
                  displayName:
                    typeof printer.displayName === "string"
                      ? printer.displayName
                      : printer.name,
                  isDefault: printer.isDefault === true,
                }))
            : [];

        if (controller.signal.aborted) return;

        setPrinters(availablePrinters);

        if (availablePrinters.length === 0) {
          setPrinterError(
            "No printers available at this shop. Please contact the shop."
          );
          return;
        }

        const defaultPrinter = availablePrinters.find(
          (printer) => printer.isDefault
        );

        setSelectedPrinter(
          (defaultPrinter || availablePrinters[0]).name
        );
      } catch (error) {
        if (
          error instanceof Error &&
          error.name === "AbortError"
        ) {
          return;
        }

        console.error("Printer loading error:", error);

        if (!controller.signal.aborted) {
          setPrinterError(
            error instanceof Error
              ? error.message
              : "Unable to load printers."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setPrintersLoading(false);
        }
      }
    }

    loadPrinters();

    return () => controller.abort();
  }, [shopId]);

  useEffect(() => {
    return () => {
      files.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, [files]);

  useEffect(() => {
    return () => {
      if (cropImageUrl) {
        URL.revokeObjectURL(cropImageUrl);
      }
    };
  }, [cropImageUrl]);

  // Customer live job status polling.
  useEffect(() => {
    if (!job?.jobId) return;

    let active = true;

    const refreshStatus = async () => {
      try {
        const response = await fetch(
          `/api/jobs/${encodeURIComponent(job.jobId)}/status?shop=${encodeURIComponent(getShopId())}`,
          {
            method: "GET",
            cache: "no-store",
          }
        );

        if (!response.ok) return;

        const result = await response.json();

        if (!active || !result.success || !result.job) return;

        setJob((previous) => {
          if (!previous || previous.jobId !== job.jobId) {
            return previous;
          }

          return {
            ...previous,
            status: result.job.status,
            message: result.job.message,
            totalFiles: result.job.totalFiles,
            completedFiles: result.job.completedFiles,
            updatedAt: result.job.updatedAt,
          };
        });
      } catch (error) {
        console.error("Status refresh error:", error);
      }
    };

    refreshStatus();

    const timer = window.setInterval(refreshStatus, 5000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [job?.jobId]);

  function handleFiles(selected: FileList | null) {
    if (!selected) return;

    const selectedFiles = Array.from(selected);

    if (!selectedFiles.length) return;

    if (selectedFiles.length > MAX_FILES) {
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

    if (hasPdf && selectedFiles.length > 1) {
      setMessage("Please select one PDF at a time.");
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

  // PDF preview rendering.
  useEffect(() => {
    if (!pdfDocument || !canvasRef.current) return;

    let cancelled = false;
    let renderTask: any;

    async function renderPdf() {
      try {
        const page = await pdfDocument.getPage(pdfPage);

        if (cancelled) return;

        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d", {
          alpha: false,
        });

        if (!canvas || !context) return;

        const originalViewport = page.getViewport({ scale: 1 });

        const previewScale = Math.min(
          1.2,
          900 / originalViewport.width
        );

        const viewport = page.getViewport({
          scale: previewScale,
        });

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        renderTask = page.render({
          canvasContext: context,
          viewport,
        });

        await renderTask.promise;
      } catch (error: any) {
        if (
          error?.name !== "RenderingCancelledException" &&
          !cancelled
        ) {
          console.error("PDF rendering error:", error);
        }
      }
    }

    renderPdf();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDocument, pdfPage]);

  async function openImageEditor(index: number) {
    const selected = files[index];

    if (!selected) return;

    try {
      setMessage("Preparing image editor...");

      const preview = await createCropPreview(selected.file);

      setCropImageUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return preview.url;
      });

      setCropScale(preview.scale);
      setCropIndex(index);
      setCrop({ x: 0, y: 0 });
      setZoom(1);
      setRotation(0);
      setCroppedAreaPixels(null);
      setMessage("");
    } catch (error) {
      console.error("Crop preview preparation failed:", error);
      setMessage("Unable to open image editor. Please try a smaller image.");
    }
  }

  function closeImageEditor() {
    if (cropImageUrl) {
      URL.revokeObjectURL(cropImageUrl);
    }

    setCropImageUrl(null);
    setCropScale(1);
    setCropIndex(null);
    setCroppedAreaPixels(null);
  }

  async function applyImageCrop() {
    if (
      cropIndex === null ||
      !croppedAreaPixels ||
      !files[cropIndex]
    ) {
      setMessage("Please select a crop area first.");
      return;
    }

    setCropSaving(true);

    try {
      const selected = files[cropIndex];

      const originalCropArea: Area = {
        x: croppedAreaPixels.x / cropScale,
        y: croppedAreaPixels.y / cropScale,
        width: croppedAreaPixels.width / cropScale,
        height: croppedAreaPixels.height / cropScale,
      };

      const blob = await getCroppedImage(
        selected.url,
        originalCropArea,
        rotation
      );

      const editedFile = new File(
        [blob],
        selected.file.name.replace(/\.[^.]+$/, "") + "-edited.jpg",
        { type: "image/jpeg" }
      );

      const newUrl = URL.createObjectURL(editedFile);

      URL.revokeObjectURL(selected.url);

      setFiles((previous) =>
        previous.map((item, index) =>
          index === cropIndex
            ? { file: editedFile, url: newUrl }
            : item
        )
      );

      closeImageEditor();
      setMessage("Image edited successfully.");
    } catch (error) {
      console.error(error);
      setMessage("Unable to edit image. Please try again.");
    } finally {
      setCropSaving(false);
    }
  }

  async function preparePdfFile(file: File): Promise<File> {
    const outputBytes = await createPdfOutputBytes(
      file,
      customPages,
      pagesPerSheet,
      orientation
    );

    const safeBuffer = new ArrayBuffer(outputBytes.byteLength);

    new Uint8Array(safeBuffer).set(outputBytes);

    return new File(
      [safeBuffer],
      file.name.replace(/\.pdf$/i, "") +
        `-${pagesPerSheet}-up.pdf`,
      { type: "application/pdf" }
    );
  }

  // Build preview from the same composed PDF bytes used for upload.
  useEffect(() => {
    if (!isPdf || !files[0]) {
      setPdfDocument(null);
      setPdfPage(1);
      setPdfPageCount(0);
      setOriginalPdfPageCount(0);
      setPdfPreviewLoading(false);
      return;
    }

    let cancelled = false;

    let loadingTask:
      | ReturnType<typeof pdfjsLib.getDocument>
      | null = null;

    setPdfPreviewLoading(true);
    setPdfDocument(null);
    setPdfPage(1);
    setPdfPageCount(0);

    async function buildPreview() {
      try {
        const selectedFile = files[0].file;

        const sourceBytes = await selectedFile.arrayBuffer();

        const sourceDocument = await PDFDocument.load(sourceBytes);

        if (cancelled) return;

        setOriginalPdfPageCount(sourceDocument.getPageCount());

        const bytes = await createPdfOutputBytes(
          selectedFile,
          customPages,
          pagesPerSheet,
          orientation
        );

        if (cancelled) return;

        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(bytes),
        });

        const loadedDocument = await loadingTask.promise;

        if (cancelled) {
          await loadingTask.destroy().catch(() => undefined);
          return;
        }

        setPdfDocument(loadedDocument);
        setPdfPageCount(loadedDocument.numPages);
      } catch (error) {
        if (!cancelled) {
          setPdfDocument(null);
          setPdfPageCount(0);

          setMessage(
            error instanceof Error
              ? error.message
              : "PDF preview failed."
          );
        }
      } finally {
        if (!cancelled) {
          setPdfPreviewLoading(false);
        }
      }
    }

    buildPreview();

    return () => {
      cancelled = true;

      if (loadingTask) {
        void loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [isPdf, files, customPages, pagesPerSheet, orientation]);

  async function createA4Image(): Promise<Blob> {
    const canvas = await renderA4Canvas({
      images,
      colorMode,
      orientation,
      imageLayout,
      customWidthMm,
      customHeightMm,
      maintainAspectRatio,
      outputScale: 1,
    });

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          canvas.width = 0;
          canvas.height = 0;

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

  async function startPrint() {
    if (!files.length) {
      setMessage("Please select documents first.");
      return;
    }

    if (job) {
      setMessage("This document already has a print job.");
      return;
    }

    const currentShopId = getShopId();

    if (!currentShopId) {
      setMessage(
        "Invalid shop QR code. Please scan the correct shop QR."
      );
      return;
    }

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidPattern.test(currentShopId)) {
      setMessage("Invalid Shop ID.");
      return;
    }

    if (printersLoading) {
      setMessage("Please wait while shop printers are loading.");
      return;
    }

    if (!selectedPrinter) {
      setMessage("Please select an available printer.");
      return;
    }

    if (
      !printers.some(
        (printer) => printer.name === selectedPrinter
      )
    ) {
      setMessage("Selected printer is not available. Please refresh.");
      return;
    }

    setLoading(true);

    try {
      setMessage("Preparing your documents...");

      const filesToUpload = await prepareFiles();

      const totalSize = filesToUpload.reduce(
        (total, file) => total + file.size,
        0
      );

      if (totalSize > MAX_FILE_SIZE) {
        throw new Error(
          "Prepared document exceeds the 50 MB upload limit."
        );
      }

      const formData = new FormData();

      filesToUpload.forEach((file) => {
        formData.append("files", file, file.name);
      });

      formData.append("colorMode", colorMode);
      formData.append("orientation", orientation);
      formData.append("copies", String(copies));
      formData.append("pagesPerSheet", String(pagesPerSheet));

      formData.append("printerName", selectedPrinter);

      setMessage("Uploading documents...");

      const response = await fetch(
        `/api/upload?shop=${encodeURIComponent(currentShopId)}`,
        {
          method: "POST",
          body: formData,
        }
      );

      const result = await response.json();

      // FIX: Upload API returns job fields at the top level.
      // It does not return a nested result.job object.
      if (!response.ok || !result.success || !result.jobId) {
        throw new Error(
          result.message || "Unable to upload documents."
        );
      }

      setJob({
        jobId: result.jobId,
        status: result.status || "pending",
        printerName: selectedPrinter,
        totalFiles: result.totalFiles ?? filesToUpload.length,
        completedFiles: 0,
        message:
          result.message || "Waiting for shop owner approval.",
        updatedAt: null,
      });

      setMessage(
        "Documents uploaded successfully. Waiting for shop owner approval."
      );
    } catch (error) {
      console.error("Upload error:", error);

      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to upload documents."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            GMK SMART XEROX
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Upload, Preview & Print
          </p>

          {!shopId && (
            <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
              Shop QR code is missing. Please scan the QR code provided by the shop.
            </p>
          )}
        </header>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className="min-w-0 space-y-5">
            <div className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
              <h2 className="font-semibold text-slate-900">
                Select Documents
              </h2>

              <label className="mt-4 flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-blue-300 p-5 text-center transition hover:bg-blue-50">
                <span className="font-semibold text-blue-600">
                  Choose PDF or Photos
                </span>

                <span className="mt-2 text-xs text-slate-500 sm:text-sm">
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
                  className="mt-3 flex min-w-0 items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800">
                      {item.file.name}
                    </p>

                    <p className="text-xs text-slate-500">
                      {(item.file.size / 1024 / 1024).toFixed(1)} MB
                    </p>
                  </div>

                  <div className="flex shrink-0 gap-2">
                    {item.file.type.startsWith("image/") && (
                      <button
                        type="button"
                        onClick={() => openImageEditor(index)}
                        disabled={loading || !!job}
                        className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                      >
                        Edit
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      disabled={loading || !!job}
                      className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}

              {isPdf && (
                <div className="mt-4 space-y-3 rounded-xl border p-4">
                  <div>
                    <label className="block text-sm font-semibold">
                      Select PDF Pages
                    </label>

                    <input
                      type="text"
                      value={customPages}
                      disabled={loading || !!job}
                      onChange={(event) => {
                        setCustomPages(event.target.value);
                        setMessage("");
                      }}
                      placeholder="Example: 1,3,5-8"
                      className="mt-2 w-full rounded-xl border p-3 text-base"
                    />

                    <p className="mt-2 text-xs text-slate-500">
                      Leave empty to print all pages. Original PDF has{" "}
                      {originalPdfPageCount} pages.
                    </p>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold">
                      Pages per Sheet
                    </label>

                    <select
                      value={pagesPerSheet}
                      disabled={loading || !!job}
                      onChange={(event) =>
                        setPagesPerSheet(Number(event.target.value))
                      }
                      className="mt-2 w-full rounded-xl border bg-white p-3 text-base"
                    >
                      {[1, 2, 4, 6, 8, 16].map((count) => (
                        <option key={count} value={count}>
                          {count} page{count === 1 ? "" : "s"} per sheet
                        </option>
                      ))}
                    </select>

                    <p className="mt-2 text-xs text-slate-500">
                      Preview and uploaded PDF use the same page layout.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {files.length > 0 && (
              <div className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
                <h2 className="font-semibold text-slate-900">
                  Print Options
                </h2>

                <div className="mt-4">
                  <label className="block text-sm font-semibold">
                    Select Printer
                  </label>

                  {printersLoading ? (
                    <div className="mt-2 rounded-xl border bg-slate-50 p-3 text-sm text-slate-500">
                      Loading shop printers...
                    </div>
                  ) : printers.length > 0 ? (
                    <select
                      value={selectedPrinter}
                      disabled={!!job || loading}
                      onChange={(event) => {
                        setSelectedPrinter(event.target.value);
                        setMessage("");
                      }}
                      className="mt-2 w-full rounded-xl border bg-white p-3 text-base"
                    >
                      <option value="">Choose a printer</option>

                      {printers.map((printer) => (
                        <option
                          key={printer.name}
                          value={printer.name}
                        >
                          {printer.displayName}
                          {printer.isDefault ? " (Default)" : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                      {printerError || "No printers available."}
                    </div>
                  )}

                  {selectedPrinter && (
                    <p className="mt-2 text-xs text-green-700">
                      Selected:{" "}
                      {
                        printers.find(
                          (printer) =>
                            printer.name === selectedPrinter
                        )?.displayName
                      }
                    </p>
                  )}

                  {!printersLoading && printers.length > 0 && (
                    <p className="mt-2 text-xs text-slate-500">
                      Select the printer where you want your documents printed.
                    </p>
                  )}
                </div>

                <div className="mt-4">
                  <label className="block text-sm font-medium">
                    Paper Size
                  </label>

                  <input
                    value="A4"
                    readOnly
                    className="mt-2 w-full rounded-xl border bg-slate-50 p-3"
                  />
                </div>

                <div className="mt-4">
                  <label className="block text-sm font-medium">
                    Orientation
                  </label>

                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={!!job || loading}
                      onClick={() => setOrientation("portrait")}
                      className={`rounded-xl border p-3 text-sm font-medium ${
                        orientation === "portrait"
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "bg-white"
                      }`}
                    >
                      Portrait
                    </button>

                    <button
                      type="button"
                      disabled={!!job || loading}
                      onClick={() => setOrientation("landscape")}
                      className={`rounded-xl border p-3 text-sm font-medium ${
                        orientation === "landscape"
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "bg-white"
                      }`}
                    >
                      Landscape
                    </button>
                  </div>
                </div>

                {images.length === 1 && (
                  <div className="mt-4 rounded-xl border p-4">
                    <label className="block text-sm font-semibold">
                      Image Size
                    </label>

                    <select
                      value={imageLayout}
                      disabled={!!job || loading}
                      onChange={(event) =>
                        setImageLayout(event.target.value as ImageLayout)
                      }
                      className="mt-2 w-full rounded-xl border bg-white p-3"
                    >
                      <option value="fit">
                        Fit to A4 (show full image)
                      </option>
                      <option value="fill">
                        Fill A4 (may crop image)
                      </option>
                      <option value="original">Original Size</option>
                      <option value="custom">
                        Custom Width × Height
                      </option>
                    </select>

                    {imageLayout === "custom" && (
                      <div className="mt-3 space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <label className="text-sm">
                            Width (mm)
                            <input
                              type="number"
                              min="1"
                              max="1000"
                              value={customWidthMm}
                              disabled={!!job || loading}
                              onChange={(event) =>
                                setCustomWidthMm(
                                  Math.max(
                                    1,
                                    Math.min(
                                      1000,
                                      Number(event.target.value) || 1
                                    )
                                  )
                                )
                              }
                              className="mt-1 w-full rounded-xl border p-3"
                            />
                          </label>

                          <label className="text-sm">
                            Height (mm)
                            <input
                              type="number"
                              min="1"
                              max="1000"
                              value={customHeightMm}
                              disabled={!!job || loading}
                              onChange={(event) =>
                                setCustomHeightMm(
                                  Math.max(
                                    1,
                                    Math.min(
                                      1000,
                                      Number(event.target.value) || 1
                                    )
                                  )
                                )
                              }
                              className="mt-1 w-full rounded-xl border p-3"
                            />
                          </label>
                        </div>

                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={maintainAspectRatio}
                            disabled={!!job || loading}
                            onChange={(event) =>
                              setMaintainAspectRatio(event.target.checked)
                            }
                            className="h-4 w-4"
                          />
                          Maintain aspect ratio
                        </label>
                      </div>
                    )}

                    <p className="mt-2 text-xs text-slate-500">
                      Custom dimensions are in millimetres.
                    </p>
                  </div>
                )}

                <div className="mt-4">
                  <label className="block text-sm font-medium">
                    Color Mode
                  </label>

                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={!!job || loading}
                      onClick={() => setColorMode("color")}
                      className={`rounded-xl border p-3 text-sm font-medium ${
                        colorMode === "color"
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "bg-white"
                      }`}
                    >
                      Color
                    </button>

                    <button
                      type="button"
                      disabled={!!job || loading}
                      onClick={() => setColorMode("bw")}
                      className={`rounded-xl border p-3 text-sm font-medium ${
                        colorMode === "bw"
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "bg-white"
                      }`}
                    >
                      Black & White
                    </button>
                  </div>
                </div>

                <div className="mt-4">
                  <label className="block text-sm font-medium">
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
                </div>

                <button
                  type="button"
                  onClick={startPrint}
                  disabled={
                    loading ||
                    !!job ||
                    !files.length ||
                    !shopId ||
                    printersLoading ||
                    !selectedPrinter ||
                    printers.length === 0
                  }
                  className="mt-5 w-full rounded-xl bg-blue-600 p-4 font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {loading
                    ? "Please wait..."
                    : printersLoading
                      ? "Loading printers..."
                      : printers.length === 0
                        ? "Printer unavailable"
                        : "Upload & Print"}
                </button>
              </div>
            )}
          </section>

          <section className="h-fit min-w-0 rounded-2xl bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">
                Document Preview
              </h2>

              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs">
                A4 · {orientation}
              </span>
            </div>

            {isPdf && pdfPreviewLoading ? (
              <div className="flex min-h-64 items-center justify-center rounded-xl border text-sm text-slate-500">
                Preparing PDF preview...
              </div>
            ) : isPdf && pdfDocument ? (
              <>
                <div className="overflow-hidden rounded-lg border bg-slate-100 p-2">
                  <canvas
                    ref={canvasRef}
                    className="mx-auto h-auto max-w-full bg-white shadow-sm"
                  />
                </div>

                <div className="mt-4 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={pdfPage <= 1}
                    onClick={() => setPdfPage((page) => page - 1)}
                    className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40 sm:px-4"
                  >
                    Previous
                  </button>

                  <span className="text-xs sm:text-sm">
                    Sheet {pdfPage} / {pdfPageCount}
                  </span>

                  <button
                    type="button"
                    disabled={pdfPage >= pdfPageCount}
                    onClick={() => setPdfPage((page) => page + 1)}
                    className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40 sm:px-4"
                  >
                    Next
                  </button>
                </div>
              </>
            ) : isPdf ? (
              <div className="flex min-h-64 items-center justify-center rounded-xl border text-sm text-slate-500">
                Enter a valid PDF page range to preview.
              </div>
            ) : images.length > 0 ? (
              <ImagePreview
                images={images}
                colorMode={colorMode}
                orientation={orientation}
                imageLayout={imageLayout}
                customWidthMm={customWidthMm}
                customHeightMm={customHeightMm}
                maintainAspectRatio={maintainAspectRatio}
              />
            ) : (
              <div className="flex min-h-64 items-center justify-center rounded-xl border-2 border-dashed border-slate-200 text-sm text-slate-400">
                Select PDF or images to preview.
              </div>
            )}

            <p className="mt-4 text-xs text-slate-500">
              Single-image size follows the selected Image Size option.
              Two images remain arranged side by side.
            </p>
          </section>
        </div>

        {job && (
          <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold">
                Print Status
              </h2>

              {!isTerminal && (
                <span className="flex items-center gap-2 text-xs text-blue-600">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-blue-600" />
                  Live updates
                </span>
              )}
            </div>

            <div className="mt-4 space-y-4">
              <div className="flex flex-col gap-1 text-sm">
                <span className="text-slate-500">Job ID</span>
                <span className="break-all font-medium">
                  {job.jobId}
                </span>
              </div>

              {job.printerName && (
                <div className="flex flex-col gap-1 text-sm">
                  <span className="text-slate-500">Selected Printer</span>
                  <span className="break-all font-medium">
                    {printers.find(
                      (printer) => printer.name === job.printerName
                    )?.displayName || job.printerName}
                  </span>
                </div>
              )}

              <div>
                <p className="mb-2 text-sm text-slate-500">
                  Current print status
                </p>

                <span
                  className={`inline-flex rounded-full px-3 py-2 text-sm font-semibold ${getStatusColor(
                    job.status
                  )}`}
                >
                  {getStatusLabel(job.status)}
                </span>
              </div>

              {job.totalFiles > 0 && (
                <div>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="text-slate-500">
                      Document progress
                    </span>

                    <span className="font-semibold">
                      {job.completedFiles} / {job.totalFiles}
                    </span>
                  </div>

                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          (job.completedFiles / job.totalFiles) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <p className="text-sm text-slate-600">
                {job.message}
              </p>

              {job.updatedAt && (
                <p className="text-xs text-slate-400">
                  Last updated:{" "}
                  {new Date(job.updatedAt).toLocaleTimeString()}
                </p>
              )}
            </div>
          </section>
        )}

        {message && (
          <div
            role="status"
            className="break-words rounded-xl bg-white p-4 text-center text-sm text-slate-700 shadow-sm"
          >
            {message}
          </div>
        )}

        <footer className="pb-3 text-center text-xs text-slate-400">
          GMK TechGen IT Solutions
        </footer>
      </div>

      {cropIndex !== null && files[cropIndex] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4">
          <div className="flex max-h-[95dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b p-3 sm:p-4">
              <div>
                <h2 className="font-bold">Edit Image</h2>
                <p className="text-xs text-slate-500">
                  Crop, rotate and zoom your photo
                </p>
              </div>

              <button
                type="button"
                onClick={closeImageEditor}
                disabled={cropSaving}
                className="rounded-lg border px-3 py-2 text-sm"
              >
                Close
              </button>
            </div>

            <div className="relative h-[42dvh] min-h-56 w-full shrink-0 bg-slate-900 sm:h-[55dvh]">
              <Cropper
                image={cropImageUrl || files[cropIndex].url}
                crop={crop}
                zoom={zoom}
                rotation={rotation}
                aspect={undefined}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={(_, pixels) =>
                  setCroppedAreaPixels(pixels)
                }
                objectFit="contain"
                zoomSpeed={0.15}
                restrictPosition
              />
            </div>

            <div className="space-y-3 overflow-y-auto p-3 sm:p-4">
              <div>
                <div className="mb-2 flex justify-between text-sm">
                  <label className="font-medium">Zoom</label>
                  <span>{zoom.toFixed(1)}x</span>
                </div>

                <input
                  type="range"
                  min="1"
                  max="3"
                  step="0.1"
                  value={zoom}
                  onChange={(event) =>
                    setZoom(Number(event.target.value))
                  }
                  className="w-full"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setRotation((value) => (value - 90 + 360) % 360)
                  }
                  className="rounded-xl border px-2 py-3 text-xs font-medium sm:text-sm"
                >
                  ↶ Rotate Left
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setRotation((value) => (value + 90) % 360)
                  }
                  className="rounded-xl border px-2 py-3 text-xs font-medium sm:text-sm"
                >
                  ↷ Rotate Right
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setRotation(0);
                    setCrop({ x: 0, y: 0 });
                  }}
                  className="rounded-xl border px-2 py-3 text-xs font-medium sm:text-sm"
                >
                  Reset
                </button>
              </div>

              <button
                type="button"
                onClick={applyImageCrop}
                disabled={cropSaving || !croppedAreaPixels}
                className="w-full rounded-xl bg-blue-600 p-4 font-semibold text-white disabled:opacity-50"
              >
                {cropSaving ? "Applying..." : "Apply Crop & Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ImagePreview({
  images,
  colorMode,
  orientation,
  imageLayout,
  customWidthMm,
  customHeightMm,
  maintainAspectRatio,
}: {
  images: SelectedFile[];
  colorMode: "color" | "bw";
  orientation: "portrait" | "landscape";
  imageLayout: ImageLayout;
  customWidthMm: number;
  customHeightMm: number;
  maintainAspectRatio: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderedCanvas: HTMLCanvasElement | null = null;

    async function draw() {
      try {
        renderedCanvas = await renderA4Canvas({
          images,
          colorMode,
          orientation,
          imageLayout,
          customWidthMm,
          customHeightMm,
          maintainAspectRatio,
          outputScale: 0.3,
        });

        if (cancelled) return;

        const targetCanvas = canvasRef.current;

        const targetContext = targetCanvas?.getContext("2d", {
          alpha: false,
        });

        if (!targetCanvas || !targetContext) return;

        targetCanvas.width = renderedCanvas.width;
        targetCanvas.height = renderedCanvas.height;

        targetContext.fillStyle = "#ffffff";
        targetContext.fillRect(
          0,
          0,
          targetCanvas.width,
          targetCanvas.height
        );

        targetContext.drawImage(renderedCanvas, 0, 0);
      } catch (error) {
        if (!cancelled) {
          console.error("Image preview error:", error);
        }
      } finally {
        if (renderedCanvas) {
          renderedCanvas.width = 0;
          renderedCanvas.height = 0;
          renderedCanvas = null;
        }
      }
    }

    draw();

    return () => {
      cancelled = true;
    };
  }, [
    images,
    colorMode,
    orientation,
    imageLayout,
    customWidthMm,
    customHeightMm,
    maintainAspectRatio,
  ]);

  return (
    <div className="overflow-hidden rounded-lg bg-slate-200 p-2">
      <canvas
        ref={canvasRef}
        className="mx-auto h-auto max-w-full bg-white shadow-md"
      />
    </div>
  );
}
