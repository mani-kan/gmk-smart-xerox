
const nextApp = require("next");
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const http = require("http");
const os = require("os");
const { pathToFileURL } = require("url");

const {
  initializeDatabase,
  getDatabaseStatus,
  listCustomers,
  createCustomer,
  updateCustomer,
  getCustomerHistory,
  createOrder,
  getOrders,
  getOrderById,
  addOrderDocument
} = require("./database.cjs");

const LAN_PORT = 4317;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const LAN_TOKEN = crypto.randomBytes(32).toString("hex");

// CLOUD AGENT
const CLOUD_API_URL = "https://gmk-smart-xerox-omega.vercel.app";
const CLOUD_POLL_INTERVAL_MS = 10000;
let cloudPollTimer = null;
let cloudPollInProgress = false;
const activeCloudJobs = new Set();

// PERSISTENT CLOUD PRINT PROTECTION
const cloudPrintLedger = new Map();

let cloudLedgerLoaded = false;

function getCloudLedgerPath() {
  return path.join(
    app.getPath("userData"),
    "GMK-SMART-XEROX",
    "cloud-print-ledger.json"
  );
}

function loadCloudPrintLedger() {
  if (cloudLedgerLoaded) return;

  const ledgerPath = getCloudLedgerPath();

  fs.mkdirSync(path.dirname(ledgerPath), {
    recursive: true,
  });

  try {
    if (fs.existsSync(ledgerPath)) {
      const data = JSON.parse(
        fs.readFileSync(ledgerPath, "utf8")
      );

      for (const [jobId, record] of Object.entries(data)) {
        if (
          /^[0-9a-f-]{36}$/i.test(jobId) &&
          record &&
          typeof record.state === "string"
        ) {
          cloudPrintLedger.set(jobId, record);
        }
      }
    }
  } catch (error) {
    throw new Error(
      `Cloud print ledger could not be loaded: ${error.message}`
    );
  }

  cloudLedgerLoaded = true;
}

function saveCloudPrintLedger() {
  const ledgerPath = getCloudLedgerPath();

  fs.mkdirSync(path.dirname(ledgerPath), {
    recursive: true,
  });

  const data = Object.fromEntries(cloudPrintLedger);

  const temporaryPath =
    `${ledgerPath}.${process.pid}.${crypto.randomUUID()}.tmp`;

  fs.writeFileSync(
    temporaryPath,
    JSON.stringify(data, null, 2),
    { flag: "wx" }
  );

  fs.renameSync(temporaryPath, ledgerPath);
}

function getCloudPrintRecord(jobId) {
  loadCloudPrintLedger();
  return cloudPrintLedger.get(jobId) || null;
}

function recordCloudPrintState(jobId, state, message) {
  loadCloudPrintLedger();

  cloudPrintLedger.set(jobId, {
    state,
    message: String(message || ""),
    updatedAt: new Date().toISOString(),
  });

  saveCloudPrintLedger();
}

let mainWindow = null;
let lanServer = null;
let nextHttpServer = null;

const printJobs = new Map();

// -------------------------------------
// STORAGE
// -------------------------------------

function getUploadDirectory() {
  const directory = path.resolve(
    process.env.GMK_UPLOAD_DIR ||
      (app.isPackaged
        ? path.join(
            app.getPath("userData"),
            "GMK-SMART-XEROX",
            "customer-uploads"
          )
        : path.join(
            process.cwd(),
            "storage",
            "customer-uploads"
          ))
  );

  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

// -------------------------------------
// CUSTOMER VALIDATION
// -------------------------------------

function normalizeMobile(value) {
  if (!value) return null;

  let digits = String(value).replace(/\D/g, "");

  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  }

  if (digits.length !== 10) {
    throw new Error("Enter a valid 10-digit mobile number.");
  }

  return digits;
}

function validateCustomer(data) {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid customer details.");
  }

  const name = String(data.name || "").trim();
  const email = String(data.email || "").trim();
  const mobile = normalizeMobile(String(data.mobile || "").trim());

  if (name.length < 2 || name.length > 100) {
    throw new Error("Customer name must contain 2 to 100 characters.");
  }

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }

  return { name, mobile, email };
}

// -------------------------------------
// PRINTER HELPERS
// -------------------------------------

async function getConnectedPrinters(webContents = null) {
  const contents =
    webContents ||
    (mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents
      : null);

  if (!contents || contents.isDestroyed()) {
    throw new Error("Printer service unavailable.");
  }

  const printers = await contents.getPrintersAsync();

  return printers.map((printer) => ({
    name: printer.name,
    displayName: printer.displayName || printer.name,
    description: printer.description || "",
    isDefault: Boolean(printer.isDefault),
    status: printer.status
  }));
}

function isPhysicalPrinter(printer) {
  const name = `${printer.name} ${printer.displayName}`.toLowerCase();

  const virtualPrinters = [
    "onenote",
    "microsoft print to pdf",
    "microsoft xps",
    "xps document writer",
    "fax",
    "adobe pdf",
    "cute pdf",
    "pdfcreator",
    "print to pdf"
  ];

  return !virtualPrinters.some((item) => name.includes(item));
}

async function getPhysicalPrinters(webContents = null) {
  const printers = await getConnectedPrinters(webContents);
  return printers.filter(isPhysicalPrinter);
}

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const list of Object.values(interfaces)) {
    for (const item of list || []) {
      if (item.family === "IPv4" && !item.internal) {
        addresses.push(item.address);
      }
    }
  }

  return [...new Set(addresses)];
}

function getSafeUploadedFile(storedName) {
  if (
    typeof storedName !== "string" ||
    storedName.length > 255 ||
    path.basename(storedName) !== storedName ||
    storedName.includes("..")
  ) {
    throw new Error("Invalid uploaded file name.");
  }

  const extension = path.extname(storedName).toLowerCase();

  if (![".pdf", ".jpg", ".jpeg", ".png"].includes(extension)) {
    throw new Error("Unsupported file type.");
  }

  const uploadDir = getUploadDirectory();
  const filePath = path.resolve(uploadDir, storedName);

  if (path.dirname(filePath) !== uploadDir) {
    throw new Error("Invalid file path.");
  }

  if (!fs.existsSync(filePath)) {
    throw new Error(`Uploaded file not found: ${storedName}`);
  }

  const stats = fs.statSync(filePath);

  if (!stats.isFile() || stats.size === 0 || stats.size > MAX_FILE_SIZE) {
    throw new Error("Invalid uploaded file size.");
  }

  return filePath;
}

// -------------------------------------
// TEMPORARY FILE CLEANUP
// -------------------------------------

function cleanupPrintJobFiles(job) {
  if (!job || !Array.isArray(job.storedFiles)) return;

  const uploadDir = getUploadDirectory();

  for (const storedName of job.storedFiles) {
    try {
      if (
        typeof storedName !== "string" ||
        path.basename(storedName) !== storedName ||
        storedName.includes("..")
      ) {
        continue;
      }

      const filePath = path.resolve(uploadDir, storedName);

      if (path.dirname(filePath) !== uploadDir) {
        continue;
      }

      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (error) {
      console.error("Temporary file cleanup failed:", error);
    }
  }

  job.storedFiles = [];
}

// -------------------------------------
// PRINT ONE FILE
// -------------------------------------




function printOneFile(filePath, options = {}) {
  return new Promise((resolve) => {
    let printWindow = null;
    let settled = false;
    let tempDirectory = null;
    let timeout = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;

      if (timeout) clearTimeout(timeout);

      if (printWindow && !printWindow.isDestroyed()) {
        printWindow.close();
      }

      if (tempDirectory) {
        try {
          fs.rmSync(tempDirectory, {
            recursive: true,
            force: true,
          });
        } catch (error) {
          console.error("Print temp cleanup failed:", error);
        }
      }

      resolve(result);
    };

    async function startPrinting() {
      try {
        if (!fs.existsSync(filePath)) {
          throw new Error("Print file not found.");
        }

        const extension = path.extname(filePath).toLowerCase();
        const isImage = [".jpg", ".jpeg", ".png"].includes(extension);
        const isPdf = extension === ".pdf";

        if (!isImage && !isPdf) {
          throw new Error("Unsupported print file type.");
        }

        printWindow = new BrowserWindow({
          show: false,
          width: 1200,
          height: 1600,
          autoHideMenuBar: true,
          backgroundColor: "#ffffff",
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: false,
          },
        });

        const landscape = options.landscape === true;

        if (isImage) {
          const imageBuffer = fs.readFileSync(filePath);

          const mimeType =
            extension === ".png" ? "image/png" : "image/jpeg";

          const imageData =
            `data:${mimeType};base64,${imageBuffer.toString("base64")}`;

          const pageWidth = landscape ? "297mm" : "210mm";
          const pageHeight = landscape ? "210mm" : "297mm";

          const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 0; }
html, body {
  margin: 0;
  padding: 0;
  width: ${pageWidth};
  height: ${pageHeight};
  background: #fff !important;
}
* {
  box-sizing: border-box;
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}
.page {
  width: ${pageWidth};
  height: ${pageHeight};
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #fff !important;
}
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
</head>
<body>
<div class="page">
  <img id="print-image" src="${imageData}" />
</div>
<script>
window.__GMK_PRINT_READY = false;
const image = document.getElementById("print-image");

image.onload = async () => {
  try {
    if (image.decode) await image.decode();
    window.__GMK_PRINT_READY = true;
  } catch (error) {
    window.__GMK_PRINT_ERROR = error.message;
  }
};

image.onerror = () => {
  window.__GMK_PRINT_ERROR = "Image could not be loaded.";
};
</script>
</body>
</html>`;

          tempDirectory = fs.mkdtempSync(
            path.join(app.getPath("temp"), "gmk-print-")
          );

          const htmlPath = path.join(tempDirectory, "image-print.html");
          fs.writeFileSync(htmlPath, html, "utf8");

          await printWindow.loadURL(pathToFileURL(htmlPath).href);

          let imageReady = false;

          for (let attempt = 0; attempt < 100; attempt++) {
            if (
              printWindow.isDestroyed() ||
              printWindow.webContents.isDestroyed()
            ) {
              throw new Error("Image print window was closed.");
            }

            const state = await printWindow.webContents.executeJavaScript(
              "({ready: window.__GMK_PRINT_READY === true, error: window.__GMK_PRINT_ERROR || ''})"
            );

            if (state.error) throw new Error(state.error);

            if (state.ready) {
              imageReady = true;
              break;
            }

            await new Promise((r) => setTimeout(r, 100));
          }

          if (!imageReady) {
            throw new Error("Image loading timed out.");
          }
        }

        if (isPdf) {
          const pdfJsEntry = require.resolve(
            "pdfjs-dist/legacy/build/pdf.mjs"
          );

          const pdfJsWorker = require.resolve(
            "pdfjs-dist/legacy/build/pdf.worker.mjs"
          );

          const pdfJsEntryUrl = pathToFileURL(pdfJsEntry).href;
          const pdfJsWorkerUrl = pathToFileURL(pdfJsWorker).href;
          const pdfBase64 = fs.readFileSync(filePath).toString("base64");

          const pageWidth = landscape ? "297mm" : "210mm";
          const pageHeight = landscape ? "210mm" : "297mm";

          const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
@page {
  size: A4 ${landscape ? "landscape" : "portrait"};
  margin: 0;
}
html, body {
  margin: 0;
  padding: 0;
  background: #fff;
}
* {
  box-sizing: border-box;
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}
.page {
  width: ${pageWidth};
  height: ${pageHeight};
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #fff;
  page-break-after: always;
  break-after: page;
}
.page:last-child {
  page-break-after: auto;
  break-after: auto;
}
canvas {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
@media screen {
  body { width: ${pageWidth}; }
}
</style>
</head>
<body>
<div id="pages"></div>

<script type="module">
window.__GMK_PRINT_READY = false;
window.__GMK_PRINT_ERROR = "";

try {
  const pdfjsLib = await import(${JSON.stringify(pdfJsEntryUrl)});

  pdfjsLib.GlobalWorkerOptions.workerSrc =
    ${JSON.stringify(pdfJsWorkerUrl)};

  const binary = atob(${JSON.stringify(pdfBase64)});
  const data = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    data[i] = binary.charCodeAt(i);
  }

  const loadingTask = pdfjsLib.getDocument({
    data,
    isEvalSupported: false
  });

  const pdf = await loadingTask.promise;
  const container = document.getElementById("pages");

  const targetWidth = ${landscape ? 1122 : 794};
  const targetHeight = ${landscape ? 794 : 1122};

  for (
    let pageNumber = 1;
    pageNumber <= pdf.numPages;
    pageNumber++
  ) {
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });

    const scale =
      Math.min(
        targetWidth / baseViewport.width,
        targetHeight / baseViewport.height
      ) * 2;

    const viewport = page.getViewport({ scale });

    const wrapper = document.createElement("section");
    wrapper.className = "page";

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });

    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    canvas.style.width = (viewport.width / 2) + "px";
    canvas.style.height = (viewport.height / 2) + "px";

    wrapper.appendChild(canvas);
    container.appendChild(wrapper);

    await page.render({
      canvasContext: context,
      viewport,
      background: "#ffffff"
    }).promise;

    page.cleanup();
  }

  await document.fonts.ready;

  await new Promise(resolve =>
    requestAnimationFrame(() =>
      requestAnimationFrame(resolve)
    )
  );

  window.__GMK_PRINT_PAGE_COUNT = pdf.numPages;
  window.__GMK_PRINT_READY = true;

  await pdf.destroy();

} catch (error) {
  window.__GMK_PRINT_ERROR =
    error && error.message ? error.message : String(error);
}
</script>
</body>
</html>`;

          tempDirectory = fs.mkdtempSync(
            path.join(app.getPath("temp"), "gmk-pdf-print-")
          );

          const htmlPath = path.join(
            tempDirectory,
            "pdf-print.html"
          );

          fs.writeFileSync(htmlPath, html, "utf8");

          await printWindow.loadURL(pathToFileURL(htmlPath).href);

          let pdfReady = false;

          for (let attempt = 0; attempt < 600; attempt++) {
            if (
              printWindow.isDestroyed() ||
              printWindow.webContents.isDestroyed()
            ) {
              throw new Error("PDF print window was closed.");
            }

            const state = await printWindow.webContents.executeJavaScript(
              "({ready: window.__GMK_PRINT_READY === true, error: window.__GMK_PRINT_ERROR || '', pages: window.__GMK_PRINT_PAGE_COUNT || 0})"
            );

            if (state.error) {
              throw new Error(`PDF rendering failed: ${state.error}`);
            }

            if (state.ready && state.pages > 0) {
              pdfReady = true;
              break;
            }

            await new Promise((r) => setTimeout(r, 100));
          }

          if (!pdfReady) {
            throw new Error(
              "PDF rendering timed out. No print request was sent."
            );
          }
        }

        if (
          !printWindow ||
          printWindow.isDestroyed() ||
          printWindow.webContents.isDestroyed()
        ) {
          throw new Error("Print window is unavailable.");
        }

        timeout = setTimeout(() => {
          finish({
            success: false,
            message: "Printer response timed out.",
          });
        }, 60000);

        printWindow.webContents.print(
          {
            silent: true,
            printBackground: true,
            deviceName: options.deviceName,
            color: options.colorMode !== "bw",
            copies: Math.max(1, Number(options.copies) || 1),
            pageSize: "A4",
            landscape,
            margins: {
              marginType: isImage ? "none" : "printableArea",
            },
          },
          (success, failureReason) => {
            finish({
              success,
              message: success
                ? "Print request submitted to Windows."
                : failureReason || "Print failed.",
            });
          }
        );

      } catch (error) {
        console.error("GMK PRINT ERROR:", error);

        finish({
          success: false,
          message: error.message || "Unable to print document.",
        });
      }
    }

    startPrinting();
  });
}




// -------------------------------------
// PRINT REQUEST
// -------------------------------------

async function processPrintRequest(data) {
  const deviceName = String(data.deviceName || "").trim();

  if (!deviceName) {
    throw new Error("Please select a printer.");
  }

  const printers = await getPhysicalPrinters();

  const selectedPrinter = printers.find(
    (printer) => printer.name === deviceName
  );

  if (!selectedPrinter) {
    throw new Error("Selected printer is not connected.");
  }

  const copies = Math.floor(Number(data.copies) || 1);

  if (copies < 1 || copies > 100) {
    throw new Error("Copies must be between 1 and 100.");
  }

  if (
    !Array.isArray(data.files) ||
    data.files.length < 1 ||
    data.files.length > 10
  ) {
    throw new Error("Select between 1 and 10 uploaded files.");
  }

  const files = data.files.map(getSafeUploadedFile);
  const jobId = crypto.randomUUID();

  const job = {
    jobId,
    status: "printing",
    paymentStatus: "pending",
    amountPaise: null,
    paymentMethod: null,
    printerName: selectedPrinter.displayName,
    createdAt: new Date().toISOString(),
    totalFiles: files.length,
    completedFiles: 0,
    copies,
    colorMode: data.colorMode === "bw" ? "bw" : "color",
    storedFiles: [...data.files],
    message: "Printing started."
  };

  printJobs.set(jobId, job);

  for (const filePath of files) {
    const result = await printOneFile(filePath, {
      deviceName: selectedPrinter.name,
      copies,
      colorMode: job.colorMode,
      landscape: data.landscape === true
    });

    if (!result.success) {
      const failedJob = {
        ...printJobs.get(jobId),
        status: "failed",
        message: result.message
      };

      printJobs.set(jobId, failedJob);

      return {
        success: false,
        job: failedJob,
        message: result.message
      };
    }

    const currentJob = printJobs.get(jobId);

    printJobs.set(jobId, {
      ...currentJob,
      completedFiles: currentJob.completedFiles + 1
    });
  }

  const completedJob = {
    ...printJobs.get(jobId),
    status: "payment_pending",
    paymentStatus: "pending",
    message: "Print request submitted. Waiting for payment amount."
  };

  printJobs.set(jobId, completedJob);

  return {
    success: true,
    job: completedJob
  };
}

// -------------------------------------
// CLOUD AGENT
// -------------------------------------

function getCloudAgentToken() {
  return String(process.env.GMK_AGENT_TOKEN || "").trim();
}

async function cloudApi(endpoint, options = {}) {
  const token = getCloudAgentToken();

  if (!token) {
    throw new Error("GMK_AGENT_TOKEN is not configured on this PC.");
  }

  const response = await fetch(`${CLOUD_API_URL}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || result.success === false) {
    throw new Error(result.message || `Cloud API error (${response.status})`);
  }

  return result;
}

function syncCloudJob(job) {
  if (!job || !job.jobId) return;

  const cloudStatus =
    job.status === "payment_pending" ? "payment_pending" :
    job.status === "paid" ? "paid" :
    job.status;

  cloudApi("/api/agent/jobs", {
    method: "PATCH",
    body: JSON.stringify({
      jobId: job.jobId,
      status: cloudStatus,
      message: job.message,
      printerName: job.printerName || "",
      completedFiles: job.completedFiles || 0,
      amountPaise: job.amountPaise,
      paymentStatus: job.paymentStatus,
      paymentMethod: job.paymentMethod || null,
    }),
  }).catch((error) => {
    console.error("Cloud job sync failed:", job.jobId, error.message);
  });
}

async function downloadCloudFile(file, jobId, index) {
  if (!file || typeof file.downloadUrl !== "string") {
    throw new Error("Cloud download URL is missing.");
  }

  const originalName = String(file.originalName || "document.pdf");
  const extension = path.extname(originalName).toLowerCase();

  if (![".pdf", ".jpg", ".jpeg", ".png"].includes(extension)) {
    throw new Error("Unsupported cloud document type.");
  }

  const response = await fetch(file.downloadUrl);

  if (!response.ok) {
    throw new Error(`Unable to download ${originalName}.`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());

  if (!buffer.length || buffer.length > MAX_FILE_SIZE) {
    throw new Error(`${originalName} has an invalid file size.`);
  }

  const storedName = `${jobId}-${index}-${crypto.randomUUID()}${extension}`;
  const uploadDir = getUploadDirectory();
  const filePath = path.resolve(uploadDir, storedName);

  if (path.dirname(filePath) !== uploadDir) {
    throw new Error("Invalid download destination.");
  }

  fs.writeFileSync(filePath, buffer, { flag: "wx" });

  return storedName;
}


async function processCloudJob(cloudJob) {
  const jobId = String(cloudJob.jobId || "");

  if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
    throw new Error("Invalid cloud job ID.");
  }

  if (
    !Array.isArray(cloudJob.files) ||
    cloudJob.files.length < 1 ||
    cloudJob.files.length > 10
  ) {
    throw new Error("Cloud job has an invalid file list.");
  }

  // PERSISTENT DUPLICATE PRINT CHECK
  const previousRecord = getCloudPrintRecord(jobId);

  if (previousRecord) {
    console.warn(
      `Duplicate cloud job blocked: ${jobId}. State: ${previousRecord.state}`
    );
    return;
  }

  // Only physical printers are allowed.
  const printers = await getPhysicalPrinters();

  const selectedPrinter =
    printers.find((printer) => printer.isDefault) ||
    printers[0];

  if (!selectedPrinter) {
    console.log(
      `Cloud job ${jobId}: No physical printer detected. Job remains queued.`
    );
    return;
  }

  // Change cloud status before downloading.
  await cloudApi("/api/agent/jobs", {
    method: "PATCH",
    body: JSON.stringify({
      jobId,
      status: "downloading",
      message: "Shop PC is downloading your documents.",
    }),
  });

  const storedFiles = [];
  let printStarted = false;

  try {
    // DOWNLOAD FILES
    for (let index = 0; index < cloudJob.files.length; index++) {
      const storedName = await downloadCloudFile(
        cloudJob.files[index],
        jobId,
        index
      );

      storedFiles.push(storedName);
    }

    const copies = Math.max(
      1,
      Math.min(
        100,
        Math.floor(Number(cloudJob.copies) || 1)
      )
    );

    const localJob = {
      jobId,
      status: "printing",
      paymentStatus: "pending",
      amountPaise: null,
      paymentMethod: null,
      printerName: selectedPrinter.displayName,
      createdAt: cloudJob.createdAt || new Date().toISOString(),
      totalFiles: storedFiles.length,
      completedFiles: 0,
      copies,
      colorMode: cloudJob.colorMode === "bw" ? "bw" : "color",
      storedFiles: [...storedFiles],
      message: "Printing started.",
    };

    printJobs.set(jobId, localJob);

    // UPDATE CLOUD STATUS
    await cloudApi("/api/agent/jobs", {
      method: "PATCH",
      body: JSON.stringify({
        jobId,
        status: "printing",
        printerName: selectedPrinter.displayName,
        message: "Your documents are being printed.",
      }),
    });

    // IMPORTANT:
    // Persist the job ID BEFORE sending the first print request.
    // This prevents automatic duplicate printing after restart.
    recordCloudPrintState(
      jobId,
      "print_started",
      "Print request is being submitted. Automatic retry is disabled."
    );

    printStarted = true;

    // PRINT FILES
    for (const storedName of storedFiles) {
      const filePath = getSafeUploadedFile(storedName);

      const result = await printOneFile(filePath, {
        deviceName: selectedPrinter.name,
        copies,
        colorMode: localJob.colorMode,
        landscape: cloudJob.orientation === "landscape",
      });

      if (!result.success) {
        const failedJob = {
          ...printJobs.get(jobId),
          status: "failed",
          message: result.message || "Printing failed.",
        };

        printJobs.set(jobId, failedJob);

        recordCloudPrintState(
          jobId,
          "failed_after_print_started",
          failedJob.message
        );

        await cloudApi("/api/agent/jobs", {
          method: "PATCH",
          body: JSON.stringify({
            jobId,
            status: "failed",
            message: failedJob.message,
            printerName: selectedPrinter.displayName,
            completedFiles: failedJob.completedFiles,
          }),
        }).catch((error) => {
          console.error(
            "Cloud failure status update failed:",
            error.message
          );
        });

        cleanupPrintJobFiles(failedJob);
        printJobs.set(jobId, failedJob);

        return;
      }

      const currentJob = printJobs.get(jobId);

      printJobs.set(jobId, {
        ...currentJob,
        completedFiles: currentJob.completedFiles + 1,
      });
    }

    // ALL FILES SUBMITTED TO WINDOWS SPOOLER
    const completedJob = {
      ...printJobs.get(jobId),
      status: "payment_pending",
      paymentStatus: "pending",
      message: "Printing completed. Waiting for payment amount.",
    };

    printJobs.set(jobId, completedJob);

    recordCloudPrintState(
      jobId,
      "submitted",
      "All print requests were submitted to Windows."
    );

    await cloudApi("/api/agent/jobs", {
      method: "PATCH",
      body: JSON.stringify({
        jobId,
        status: "payment_pending",
        printerName: selectedPrinter.displayName,
        message: completedJob.message,
        completedFiles: completedJob.completedFiles,
        paymentStatus: "pending",
      }),
    });

    console.log("Cloud print job submitted:", jobId);
  } catch (error) {
    console.error("Cloud job processing failed:", jobId, error);

    // Never automatically retry a job after printing has started.
    if (printStarted) {
      recordCloudPrintState(
        jobId,
        "interrupted_after_print_started",
        error.message || "Print process interrupted."
      );
    }

    for (const storedName of storedFiles) {
      try {
        const uploadDir = getUploadDirectory();
        const filePath = path.resolve(uploadDir, storedName);

        if (
          path.dirname(filePath) === uploadDir &&
          fs.existsSync(filePath)
        ) {
          fs.unlinkSync(filePath);
        }
      } catch (cleanupError) {
        console.error(
          "Cloud download cleanup failed:",
          cleanupError
        );
      }
    }

    await cloudApi("/api/agent/jobs", {
      method: "PATCH",
      body: JSON.stringify({
        jobId,
        status: "failed",
        message: printStarted
          ? "Print process interrupted. Please check the printer before retrying."
          : error.message || "Shop PC could not process this job.",
      }),
    }).catch((syncError) => {
      console.error(
        "Unable to report cloud job failure:",
        syncError.message
      );
    });
  }
}



async function pollCloudJobs() {
  if (cloudPollInProgress || !getCloudAgentToken()) return;

  cloudPollInProgress = true;

  try {
    loadCloudPrintLedger();

    const result = await cloudApi("/api/agent/jobs", {
      method: "GET",
      cache: "no-store",
    });

    for (const job of result.jobs || []) {
      const jobId = String(job.jobId || "");

      if (
        job.status !== "queued" ||
        !/^[0-9a-f-]{36}$/i.test(jobId) ||
        activeCloudJobs.has(jobId)
      ) {
        continue;
      }

      // Check persistent ledger before processing.
      if (getCloudPrintRecord(jobId)) {
        console.warn(
          "Previously processed cloud job skipped:",
          jobId
        );
        continue;
      }

      activeCloudJobs.add(jobId);

      try {
        await processCloudJob(job);
      } catch (error) {
        console.error("Cloud job error:", jobId, error);
      } finally {
        activeCloudJobs.delete(jobId);
      }
    }
  } catch (error) {
    console.error("Cloud polling error:", error.message);
  } finally {
    cloudPollInProgress = false;
  }
}


function startCloudAgent() {
  if (cloudPollTimer) return;

  const enabled =
    String(process.env.GMK_CLOUD_AGENT_ENABLED || "")
      .trim()
      .toLowerCase() === "true";

  if (!enabled) {
    console.log(
      "Cloud agent disabled on this PC. Shop PC only."
    );
    return;
  }

  if (!getCloudAgentToken()) {
    console.warn(
      "Cloud agent disabled: GMK_AGENT_TOKEN is not set."
    );
    return;
  }

  console.log("GMK cloud agent started on shop PC.");

  pollCloudJobs();

  cloudPollTimer = setInterval(() => {
    pollCloudJobs();
  }, CLOUD_POLL_INTERVAL_MS);
}

// -------------------------------------
// PAYMENT HELPERS
// -------------------------------------

function getPaymentJobs() {
  return Array.from(printJobs.values()).sort(
    (a, b) =>
      new Date(b.createdAt).getTime() -
      new Date(a.createdAt).getTime()
  );
}

function setJobAmount(jobId, amount) {
  const job = printJobs.get(String(jobId));

  if (!job) {
    throw new Error("Print job not found.");
  }

  if (job.status !== "payment_pending") {
    throw new Error("This job is not waiting for payment.");
  }

  const rupees = Number(amount);

  if (
    !Number.isFinite(rupees) ||
    rupees < 1 ||
    rupees > 100000
  ) {
    throw new Error("Amount must be between ₹1 and ₹1,00,000.");
  }

  const updatedJob = {
    ...job,
    amountPaise: Math.round(rupees * 100),
    amountUpdatedAt: new Date().toISOString(),
    message: "Amount set. Waiting for customer payment."
  };

  printJobs.set(job.jobId, updatedJob);
  syncCloudJob(updatedJob);

  return updatedJob;
}

function markJobPaid(jobId) {
  const job = printJobs.get(String(jobId));

  if (!job) {
    throw new Error("Print job not found.");
  }

  if (job.status !== "payment_pending") {
    throw new Error("This job is not waiting for payment.");
  }

  if (!Number.isInteger(job.amountPaise) || job.amountPaise <= 0) {
    throw new Error("Set the payment amount before marking as paid.");
  }

  const updatedJob = {
    ...job,
    status: "paid",
    paymentStatus: "paid",
    paidAt: new Date().toISOString(),
    message: "Payment verified by shop owner."
  };

  cleanupPrintJobFiles(updatedJob);
  printJobs.set(job.jobId, updatedJob);
  syncCloudJob(updatedJob);

  return updatedJob;
}

// -------------------------------------
// LAN HTTP HELPERS
// -------------------------------------

function sendJson(response, statusCode, data) {
  if (response.destroyed || response.writableEnded) return;

  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-GMK-TOKEN"
  });

  response.end(JSON.stringify(data));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    let rejected = false;

    request.on("data", (chunk) => {
      if (rejected) return;

      size += chunk.length;

      if (size > 1024 * 1024) {
        rejected = true;
        reject(new Error("Request body too large."));
        request.destroy();
        return;
      }

      body += chunk.toString();
    });

    request.on("end", () => {
      if (rejected) return;

      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Invalid JSON request."));
      }
    });

    request.on("error", (error) => {
      if (!rejected) reject(error);
    });
  });
}

function isAuthorized(request) {
  return request.headers["x-gmk-token"] === LAN_TOKEN;
}

// -------------------------------------
// LAN SERVER
// -------------------------------------

function startLanServer() {
  if (lanServer) return;

  lanServer = http.createServer(async (request, response) => {
    const url = new URL(
      request.url || "/",
      `http://${request.headers.host || "localhost"}`
    );

    if (request.method === "OPTIONS") {
      sendJson(response, 200, { success: true });
      return;
    }

    try {
      // CUSTOMER: PRINTER LIST
      if (
        request.method === "GET" &&
        url.pathname === "/api/printers"
      ) {
        const printers = await getConnectedPrinters();

        sendJson(response, 200, {
          success: true,
          printers
        });
        return;
      }

      // CUSTOMER: PRINT REQUEST
      if (
        request.method === "POST" &&
        url.pathname === "/api/print"
      ) {
        const data = await readJsonBody(request);
        const result = await processPrintRequest(data);

        sendJson(response, result.success ? 200 : 400, result);
        return;
      }

      // CUSTOMER: PRINT STATUS
      if (
        request.method === "GET" &&
        url.pathname.startsWith("/api/print-status/")
      ) {
        const jobId = decodeURIComponent(
          url.pathname.replace("/api/print-status/", "")
        );

        const job = printJobs.get(jobId);

        if (!job) {
          sendJson(response, 404, {
            success: false,
            message: "Print job not found."
          });
          return;
        }

        sendJson(response, 200, {
          success: true,
          job: {
            jobId: job.jobId,
            status: job.status,
            paymentStatus: job.paymentStatus,
            amountPaise: job.amountPaise,
            paymentMethod: job.paymentMethod,
            printerName: job.printerName,
            totalFiles: job.totalFiles,
            completedFiles: job.completedFiles,
            message: job.message,
            createdAt: job.createdAt,
            paidAt: job.paidAt || null
          }
        });
        return;
      }

      // OWNER API SECURITY
      if (!isAuthorized(request)) {
        sendJson(response, 401, {
          success: false,
          message: "Unauthorized."
        });
        return;
      }

      // OWNER: ALL PRINT JOBS
      if (
        request.method === "GET" &&
        url.pathname === "/api/print-jobs"
      ) {
        sendJson(response, 200, {
          success: true,
          jobs: getPaymentJobs()
        });
        return;
      }

      // OWNER: SET AMOUNT
      if (
        request.method === "POST" &&
        url.pathname === "/api/payment/amount"
      ) {
        const data = await readJsonBody(request);
        const job = setJobAmount(data.jobId, data.amount);

        job.paymentMethod =
          data.paymentMethod === "upi" ? "upi" : "cash";
        syncCloudJob(job);

        sendJson(response, 200, {
          success: true,
          job
        });
        return;
      }

      // OWNER: VERIFY PAYMENT
      if (
        request.method === "POST" &&
        url.pathname === "/api/payment/verify"
      ) {
        const data = await readJsonBody(request);
        const existingJob = printJobs.get(String(data.jobId));

        if (!existingJob) {
          throw new Error("Print job not found.");
        }

        if (data.paymentMethod) {
          existingJob.paymentMethod =
            data.paymentMethod === "upi" ? "upi" : "cash";
        }

        const job = markJobPaid(data.jobId);

        sendJson(response, 200, {
          success: true,
          job
        });
        return;
      }

      sendJson(response, 404, {
        success: false,
        message: "API endpoint not found."
      });
    } catch (error) {
      console.error("GMK LAN server error:", error);

      sendJson(response, 400, {
        success: false,
        message: error.message || "Request failed."
      });
    }
  });

  lanServer.on("error", (error) => {
    console.error("GMK LAN server failed:", error);
  });

  lanServer.listen(LAN_PORT, "0.0.0.0", () => {
    console.log(
      `GMK SMART XEROX LAN server running on port ${LAN_PORT}`
    );

    for (const address of getLanAddresses()) {
      console.log(`Customer upload: http://${address}:3000/upload`);
    }
  });
}

// -------------------------------------
// PRODUCTION NEXT.JS SERVER
// -------------------------------------

async function startProductionNextServer() {
  if (!app.isPackaged) return;

  const nextServer = nextApp({
    dev: false,
    dir: app.getAppPath()
  });

  await nextServer.prepare();

  const handle = nextServer.getRequestHandler();

  await new Promise((resolve, reject) => {
    nextHttpServer = http.createServer((request, response) => {
      Promise.resolve(handle(request, response)).catch((error) => {
        console.error("Next.js request error:", error);

        if (!response.headersSent) {
          response.writeHead(500);
          response.end("Internal Server Error");
        } else if (!response.writableEnded) {
          response.end();
        }
      });
    });

    nextHttpServer.once("error", reject);

    nextHttpServer.listen(3000, "0.0.0.0", () => {
      console.log("GMK Next.js production server running on port 3000");
      resolve();
    });
  });
}

// -------------------------------------
// IPC HANDLERS
// -------------------------------------

function registerHandlers() {
  ipcMain.handle("database:get-status", () => {
    return getDatabaseStatus();
  });

  ipcMain.handle("customers:list", (_event, search = "") => {
    return listCustomers(String(search).slice(0, 100));
  });

  ipcMain.handle("customers:create", (_event, data) => {
    try {
      return {
        success: true,
        customer: createCustomer(validateCustomer(data))
      };
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw new Error("This mobile number already exists.");
      }
      throw error;
    }
  });

  ipcMain.handle("customers:update", (_event, data) => {
    try {
      const id = Number(data.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new Error("Invalid customer ID.");
      }

      return {
        success: true,
        customer: updateCustomer({
          id,
          ...validateCustomer(data)
        })
      };
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw new Error("This mobile number already exists.");
      }
      throw error;
    }
  });

  ipcMain.handle("customers:history", (_event, id) => {
    const customerId = Number(id);

    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      throw new Error("Invalid customer ID.");
    }

    return getCustomerHistory(customerId);
  });

  ipcMain.handle("orders:create", (_event, data) => {
    return {
      success: true,
      order: createOrder(data)
    };
  });

  ipcMain.handle("orders:list", (_event, search = "") => {
    return getOrders(String(search).slice(0, 100));
  });

  ipcMain.handle("orders:get-by-id", (_event, id) => {
    return getOrderById(id);
  });

  // SAVE ORDER DOCUMENT
  ipcMain.handle("documents:save", async (_event, data) => {
    if (!data || !data.orderId || !data.fileName || !data.buffer) {
      throw new Error("Invalid document data.");
    }

    const orderId = Number(data.orderId);

    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      throw new Error("Invalid order ID.");
    }

    const order = getOrderById(orderId);

    if (!order) {
      throw new Error("Order not found.");
    }

    const allowedExtensions = [".pdf", ".jpg", ".jpeg", ".png"];
    const extension = path.extname(data.fileName).toLowerCase();

    if (!allowedExtensions.includes(extension)) {
      throw new Error("Only PDF and image files are allowed.");
    }

    const buffer = Buffer.from(data.buffer);

    if (buffer.length === 0 || buffer.length > MAX_FILE_SIZE) {
      throw new Error("File must be between 1 byte and 50 MB.");
    }

    const storageDirectory = path.join(
      app.getPath("userData"),
      "GMK-SMART-XEROX",
      "documents",
      String(orderId)
    );

    fs.mkdirSync(storageDirectory, { recursive: true });

    const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
    const filePath = path.join(storageDirectory, storedName);

    fs.writeFileSync(filePath, buffer, { flag: "wx" });

    try {
      const document = addOrderDocument({
        orderId,
        originalName: path.basename(data.fileName),
        storedName,
        filePath,
        fileType: extension.slice(1),
        fileSize: buffer.length
      });

      return { success: true, document };
    } catch (error) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      throw error;
    }
  });

  // PRINTER LIST
  ipcMain.handle("printer:list", async (event) => {
    try {
      return {
        success: true,
        printers: await getPhysicalPrinters(event.sender)
      };
    } catch (error) {
      return {
        success: false,
        printers: [],
        message: error.message
      };
    }
  });

  // PRINTER STATUS
  ipcMain.handle("printer:get-status", async (event) => {
    try {
      return {
        success: true,
        printers: await getConnectedPrinters(event.sender)
      };
    } catch (error) {
      return {
        success: false,
        printers: [],
        message: error.message
      };
    }
  });

  // LAN CONNECTION DETAILS
  ipcMain.handle("printer:lan-info", () => {
    return {
      port: LAN_PORT,
      token: LAN_TOKEN,
      addresses: getLanAddresses()
    };
  });

  // DIRECT DESKTOP PRINT
  ipcMain.handle("printer:print", async (event, options = {}) => {
    try {
      const webContents = event.sender;

      if (!webContents || webContents.isDestroyed()) {
        throw new Error("Print window unavailable.");
      }

      const deviceName = String(options.deviceName || "").trim();

      if (!deviceName) {
        throw new Error("Please select a printer.");
      }

      const printers = await getPhysicalPrinters(webContents);

      const selectedPrinter = printers.find(
        (printer) => printer.name === deviceName
      );

      if (!selectedPrinter) {
        throw new Error("Selected printer is not connected.");
      }

      const copies = Math.floor(Number(options.copies) || 1);

      if (copies < 1 || copies > 100) {
        throw new Error("Copies must be between 1 and 100.");
      }

      const result = await new Promise((resolve) => {
        webContents.print(
          {
            silent: true,
            printBackground: true,
            deviceName: selectedPrinter.name,
            color: options.color !== false,
            copies,
            pageSize: "A4",
            landscape: options.landscape === true,
            margins: {
              marginType: "printableArea"
            }
          },
          (success, failureReason) => {
            resolve({
              success,
              message: success
                ? "Print request submitted to Windows."
                : failureReason || "Print failed."
            });
          }
        );
      });

      return {
        ...result,
        printerName: selectedPrinter.displayName
      };
    } catch (error) {
      return {
        success: false,
        message: error.message || "Print failed."
      };
    }
  });

  // OWNER PAYMENT MANAGEMENT
  ipcMain.handle("payment:list-jobs", () => {
    return {
      success: true,
      jobs: getPaymentJobs()
    };
  });

  ipcMain.handle("payment:set-amount", (_event, data = {}) => {
    try {
      const job = setJobAmount(data.jobId, data.amount);
      syncCloudJob(job);

      return {
        success: true,
        job
      };
    } catch (error) {
      return {
        success: false,
        message: error.message
      };
    }
  });

  ipcMain.handle("payment:mark-paid", (_event, data = {}) => {
    try {
      const job = markJobPaid(data.jobId);

      return {
        success: true,
        job
      };
    } catch (error) {
      return {
        success: false,
        message: error.message
      };
    }
  });
}

// -------------------------------------
// MAIN WINDOW
// -------------------------------------

function createWindow() {
  const preloadPath = path.join(__dirname, "preload.cjs");

  console.log("PRELOAD PATH:", preloadPath);
  console.log("PRELOAD EXISTS:", fs.existsSync(preloadPath));

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: "GMK SMART XEROX",
    backgroundColor: "#f5f7fb",
    autoHideMenuBar: true,

    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.on("preload-error", (_event, file, error) => {
    console.error("PRELOAD ERROR:", file, error);
  });

  mainWindow.webContents.on("did-finish-load", async () => {
    try {
      const bridge = await mainWindow.webContents.executeJavaScript(
        "typeof window.gmk"
      );

      console.log("GMK BRIDGE:", bridge);
    } catch (error) {
      console.error("Bridge check failed:", error);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadURL("http://127.0.0.1:3000");
}

// -------------------------------------
// APP INITIALIZATION
// -------------------------------------

app.whenReady().then(async () => {
  try {
    // Set shared upload directory BEFORE Next.js starts.
    if (app.isPackaged) {
      process.env.GMK_UPLOAD_DIR = path.join(
        app.getPath("userData"),
        "GMK-SMART-XEROX",
        "customer-uploads"
      );

      fs.mkdirSync(process.env.GMK_UPLOAD_DIR, {
        recursive: true
      });
    }

    initializeDatabase(app.getPath("userData"));
    registerHandlers();

    if (process.platform === "win32" && app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: true,
        path: process.execPath
      });
    }

    await startProductionNextServer();

    createWindow();
    startLanServer();
    startCloudAgent();

    console.log("GMK SMART XEROX initialized successfully.");
    console.log("Upload directory:", process.env.GMK_UPLOAD_DIR);
  } catch (error) {
    console.error("Application initialization failed:", error);
    app.quit();
  }
});

// -------------------------------------
// APP SHUTDOWN
// -------------------------------------

app.on("before-quit", () => {
  if (cloudPollTimer) {
    clearInterval(cloudPollTimer);
    cloudPollTimer = null;
  }

  if (lanServer) {
    lanServer.close();
    lanServer = null;
  }

  if (nextHttpServer) {
    nextHttpServer.close();
    nextHttpServer = null;
  }
});
