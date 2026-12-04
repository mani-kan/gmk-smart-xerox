
"use client";

import { useCallback, useEffect, useState } from "react";

type PrintJob = {
  jobId: string;
  status: string;
  paymentStatus: string;
  amountPaise: number | null;
  printerName: string;
  createdAt: string;
  totalFiles: number;
  completedFiles: number;
  message: string;
  paidAt?: string;
};

type Printer = {
  name: string;
  displayName: string;
  isDefault: boolean;
  status: number;
};

type LanInfo = {
  port: number;
  token: string;
  addresses: string[];
};

export default function Home() {
  const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "UPI">("Cash");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const selectedJob = jobs.find((job) => job.jobId === selectedJobId);
  const activePrinter = printers.find((printer) => printer.isDefault) || printers[0];

  const apiRequest = useCallback(
    async (endpoint: string, method = "GET", body?: unknown) => {
      if (!lanInfo || !lanInfo.addresses.length) {
        throw new Error("LAN service unavailable. Check the shop PC network.");
      }

      let lastError: Error | null = null;

      for (const address of lanInfo.addresses) {
        try {
          const response = await fetch(
            `http://${address}:${lanInfo.port}${endpoint}`,
            {
              method,
              headers: {
                "Content-Type": "application/json",
                "X-GMK-TOKEN": lanInfo.token,
              },
              body: body ? JSON.stringify(body) : undefined,
              cache: "no-store",
            }
          );

          const result = await response.json();

          if (!response.ok || !result.success) {
            throw new Error(result.message || "Request failed.");
          }

          return result;
        } catch (err) {
          lastError =
            err instanceof Error ? err : new Error("Connection failed.");
        }
      }

      throw lastError || new Error("Unable to connect to the print service.");
    },
    [lanInfo]
  );

  const loadPrinters = useCallback(async () => {
    if (!lanInfo) return;

    try {
      const result = await apiRequest("/api/printers");
      setPrinters(result.printers || []);
    } catch {
      setPrinters([]);
    }
  }, [apiRequest, lanInfo]);

  const loadJobs = useCallback(async () => {
    if (!lanInfo) return;

    try {
      const result = await apiRequest("/api/print-jobs");
      const list: PrintJob[] = result.jobs || [];

      setJobs(list);

      setSelectedJobId((current) => {
        if (current && list.some((job) => job.jobId === current)) {
          return current;
        }

        const pending = list.find(
          (job) => job.status === "payment_pending"
        );

        return pending?.jobId || list[0]?.jobId || "";
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load print jobs."
      );
    } finally {
      setLoading(false);
    }
  }, [apiRequest, lanInfo]);

  useEffect(() => {
    let mounted = true;

    async function initialize() {
      try {
        const bridge = (window as any).gmk;

        if (!bridge?.printers?.lanInfo) {
          throw new Error("Electron bridge unavailable. Restart the application.");
        }

        const info: LanInfo = await bridge.printers.lanInfo();

        if (mounted) {
          setLanInfo(info);
        }
      } catch (err) {
        if (mounted) {
          setError(
            err instanceof Error ? err.message : "Initialization failed."
          );
          setLoading(false);
        }
      }
    }

    initialize();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!lanInfo) return;

    loadPrinters();
    loadJobs();

    const interval = setInterval(() => {
      loadPrinters();
      loadJobs();
    }, 2500);

    return () => clearInterval(interval);
  }, [lanInfo, loadPrinters, loadJobs]);

  useEffect(() => {
    if (selectedJob) {
      setAmount(
        selectedJob.amountPaise !== null
          ? (selectedJob.amountPaise / 100).toFixed(2)
          : ""
      );
    } else {
      setAmount("");
    }
  }, [selectedJobId, selectedJob?.amountPaise]);

  async function saveAmount() {
    if (!selectedJob) return;

    const value = Number(amount);

    if (!Number.isFinite(value) || value < 1 || value > 100000) {
      alert("Enter an amount between ₹1 and ₹1,00,000.");
      return;
    }

    try {
      setSaving(true);

      await apiRequest("/api/payment/amount", "POST", {
        jobId: selectedJob.jobId,
        amount: value,
        paymentMethod,
      });

      await loadJobs();
      alert("Amount saved. Customer can now make payment.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Unable to save amount.");
    } finally {
      setSaving(false);
    }
  }

  async function markAsPaid() {
    if (!selectedJob) return;

    if (!selectedJob.amountPaise) {
      alert("Set the print amount first.");
      return;
    }

    const confirmed = window.confirm(
      "Have you received and verified the payment?"
    );

    if (!confirmed) return;

    try {
      setSaving(true);

      await apiRequest("/api/payment/verify", "POST", {
        jobId: selectedJob.jobId,
        paymentMethod,
      });

      await loadJobs();
      alert("Payment marked as paid.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Payment verification failed.");
    } finally {
      setSaving(false);
    }
  }

  const pendingJobs = jobs.filter(
    (job) => job.status === "payment_pending"
  );

  const printingJobs = jobs.filter(
    (job) => job.status === "printing"
  );

  const paidJobs = jobs.filter(
    (job) => job.paymentStatus === "paid"
  );

  function formatDate(value: string) {
    return new Date(value).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">

        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              GMK SMART XEROX
            </h1>
            <p className="text-sm text-slate-500">
              Print & Payment Management
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-full bg-white px-4 py-3 shadow-sm">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                printers.length ? "bg-green-500" : "bg-red-500"
              }`}
            />
            <span className="text-sm font-medium text-slate-700">
              {printers.length ? "Printer service connected" : "No printer detected"}
            </span>
          </div>
        </header>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Printing</p>
            <p className="mt-2 text-3xl font-bold text-blue-700">
              {printingJobs.length}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Payment Pending</p>
            <p className="mt-2 text-3xl font-bold text-amber-600">
              {pendingJobs.length}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Paid Jobs</p>
            <p className="mt-2 text-3xl font-bold text-green-700">
              {paidJobs.length}
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Printer Status
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Printers connected to this shop PC
              </p>
            </div>
            <span className="text-2xl">🖨️</span>
          </div>

          {printers.length === 0 ? (
            <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              No printer connected. Connect your printer and check again.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {printers.map((printer) => (
                <div
                  key={printer.name}
                  className="flex items-center justify-between rounded-xl bg-slate-50 p-4"
                >
                  <div>
                    <p className="font-semibold text-slate-800">
                      {printer.displayName}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {printer.isDefault ? "Default printer" : "Available printer"}
                    </p>
                  </div>
                  <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-700">
                    Available
                  </span>
                </div>
              ))}
            </div>
          )}

          {activePrinter && (
            <p className="mt-3 text-xs text-slate-400">
              Selected default: {activePrinter.displayName}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Print Jobs
              </h2>
              <p className="text-sm text-slate-500">
                Incoming customer print requests
              </p>
            </div>

            <button
              onClick={() => {
                loadJobs();
                loadPrinters();
              }}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              ↻ Refresh
            </button>
          </div>

          {loading ? (
            <p className="mt-5 rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">
              Loading print jobs...
            </p>
          ) : jobs.length === 0 ? (
            <div className="mt-5 rounded-xl bg-slate-50 p-8 text-center">
              <div className="text-3xl">📄</div>
              <p className="mt-2 font-medium text-slate-700">
                Waiting for print job
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Customer print requests will appear here.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {jobs.map((job) => (
                <button
                  key={job.jobId}
                  onClick={() => setSelectedJobId(job.jobId)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    selectedJobId === job.jobId
                      ? "border-blue-500 bg-blue-50"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      Job #{job.jobId.slice(0, 8)}
                    </span>

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        job.paymentStatus === "paid"
                          ? "bg-green-100 text-green-700"
                          : job.status === "failed"
                          ? "bg-red-100 text-red-700"
                          : job.status === "printing"
                          ? "bg-blue-100 text-blue-700"
                          : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {job.paymentStatus === "paid"
                        ? "Paid"
                        : job.status === "failed"
                        ? "Print Failed"
                        : job.status === "printing"
                        ? "Printing"
                        : "Payment Pending"}
                    </span>
                  </div>

                  <div className="mt-2 grid gap-1 text-xs text-slate-500 sm:grid-cols-2">
                    <span>Printer: {job.printerName}</span>
                    <span>
                      Files: {job.completedFiles}/{job.totalFiles}
                    </span>
                    <span>{formatDate(job.createdAt)}</span>
                    <span>
                      Amount:{" "}
                      {job.amountPaise !== null
                        ? `₹${(job.amountPaise / 100).toFixed(2)}`
                        : "Not set"}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {selectedJob && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-900">
              Selected Print Job
            </h2>

            <div className="mt-4 rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Job ID</p>
              <p className="mt-1 break-all text-sm font-semibold text-slate-800">
                {selectedJob.jobId}
              </p>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-slate-500">Print Status</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {selectedJob.status}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Payment Status</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {selectedJob.paymentStatus}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Printer</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {selectedJob.printerName}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Created</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {formatDate(selectedJob.createdAt)}
                  </p>
                </div>
              </div>

              <p className="mt-3 text-sm text-slate-600">
                {selectedJob.message}
              </p>
            </div>

            {selectedJob.status === "payment_pending" &&
            selectedJob.paymentStatus !== "paid" ? (
              <>
                <label className="mt-5 block text-sm font-medium text-slate-600">
                  Custom Print Amount
                </label>

                <div className="mt-2 flex items-center rounded-xl border border-slate-300 px-4 focus-within:border-blue-500">
                  <span className="text-xl font-semibold text-slate-500">₹</span>
                  <input
                    type="number"
                    min="1"
                    max="100000"
                    step="0.01"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    placeholder="Enter amount"
                    className="w-full bg-transparent p-4 text-xl font-semibold text-slate-900 outline-none"
                  />
                </div>

                <label className="mt-5 block text-sm font-medium text-slate-600">
                  Payment Method
                </label>

                <div className="mt-2 grid grid-cols-2 gap-3">
                  {(["Cash", "UPI"] as const).map((method) => (
                    <button
                      key={method}
                      onClick={() => setPaymentMethod(method)}
                      className={`rounded-xl border p-4 font-semibold ${
                        paymentMethod === method
                          ? "border-blue-600 bg-blue-50 text-blue-700"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {method === "Cash" ? "💵 Cash" : "📱 UPI"}
                    </button>
                  ))}
                </div>

                {paymentMethod === "UPI" && (
                  <p className="mt-3 rounded-xl bg-blue-50 p-4 text-sm text-blue-800">
                    Verify the customer's UPI payment in your payment app before
                    marking this job as paid.
                  </p>
                )}

                <button
                  onClick={saveAmount}
                  disabled={saving}
                  className="mt-5 w-full rounded-xl bg-blue-600 px-5 py-4 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? "Please wait..." : "Save Print Amount"}
                </button>

                {selectedJob.amountPaise !== null && (
                  <button
                    onClick={markAsPaid}
                    disabled={saving}
                    className="mt-3 w-full rounded-xl bg-green-600 px-5 py-4 font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                  >
                    {saving ? "Please wait..." : "✓ Verify Payment & Mark as Paid"}
                  </button>
                )}
              </>
            ) : selectedJob.paymentStatus === "paid" ? (
              <div className="mt-5 rounded-xl bg-green-50 p-5 text-center">
                <p className="text-lg font-bold text-green-700">
                  ✓ Payment Received
                </p>
                <p className="mt-1 text-sm text-green-700">
                  Amount: ₹{((selectedJob.amountPaise || 0) / 100).toFixed(2)}
                </p>
              </div>
            ) : (
              <p className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
                Payment controls will be available after printing is submitted.
              </p>
            )}
          </section>
        )}

        <p className="pb-4 text-center text-xs text-slate-400">
          GMK TechGen IT Solutions
        </p>
      </div>
    </main>
  );
}
