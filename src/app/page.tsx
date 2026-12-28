
"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";

type PrintJob = {
  jobId: string;
  status: string;
  printerName?: string;
  createdAt: string;
  totalFiles: number;
  completedFiles: number;
  message?: string;
};

type PendingApproval = {
  jobId: string;
  printerName?: string;
  totalFiles: number;
  copies: number;
  createdAt: string;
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

type CloudConfigStatus = {
  configured: boolean;
  enabled: boolean;
  shopId: string;
  tokenConfigured: boolean;
};

export default function Home() {
  const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [approvalAction, setApprovalAction] = useState("");
  const [error, setError] = useState("");

  // CLOUD CONFIGURATION
  const [cloudShopId, setCloudShopId] = useState("");
  const [cloudAgentToken, setCloudAgentToken] = useState("");
  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudConfigStatus | null>(null);
  const [cloudLoading, setCloudLoading] = useState(true);
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudMessage, setCloudMessage] = useState("");
  const [cloudError, setCloudError] = useState("");

  const selectedJob = jobs.find(
    (job) => job.jobId === selectedJobId
  );

  const activePrinter =
    printers.find((printer) => printer.isDefault) || printers[0];

  // LOAD CLOUD CONFIGURATION
  const loadCloudConfig = useCallback(async () => {
    try {
      const bridge = (window as any).gmk;

      if (!bridge?.cloudConfig?.get) {
        throw new Error("Cloud configuration service unavailable. Check preload.cjs.");
      }

      const result: CloudConfigStatus =
        await bridge.cloudConfig.get();

      setCloudStatus(result);
      setCloudShopId(result.shopId || "");
      setCloudEnabled(result.enabled === true);
      setCloudError("");
    } catch (err) {
      setCloudError(
        err instanceof Error
          ? err.message
          : "Unable to load cloud configuration."
      );
    } finally {
      setCloudLoading(false);
    }
  }, []);

  // SAVE CLOUD CONFIGURATION
  const saveCloudConfig = async () => {
    try {
      setCloudSaving(true);
      setCloudError("");
      setCloudMessage("");

      const bridge = (window as any).gmk;

      if (!bridge?.cloudConfig?.save) {
        throw new Error("Cloud configuration service unavailable.");
      }

      if (!cloudShopId.trim()) {
        throw new Error("Enter Shop ID.");
      }

      if (!cloudAgentToken.trim()) {
        throw new Error("Enter Agent Token.");
      }

      const result = await bridge.cloudConfig.save({
        shopId: cloudShopId.trim(),
        agentToken: cloudAgentToken.trim(),
        enabled: cloudEnabled,
      });

      if (!result?.success) {
        throw new Error(
          result?.message || "Unable to save cloud configuration."
        );
      }

      setCloudAgentToken("");
      setCloudMessage(
        "Configuration saved successfully. Restart the application to apply changes."
      );

      await loadCloudConfig();
    } catch (err) {
      setCloudError(
        err instanceof Error
          ? err.message
          : "Cloud configuration save failed."
      );
    } finally {
      setCloudSaving(false);
    }
  };

  const apiRequest = useCallback(
    async (endpoint: string) => {
      if (!lanInfo || !lanInfo.addresses.length) {
        throw new Error("LAN service unavailable. Check the shop PC network.");
      }

      let lastError: Error | null = null;

      for (const address of lanInfo.addresses) {
        try {
          const response = await fetch(
            `http://${address}:${lanInfo.port}${endpoint}`,
            {
              method: "GET",
              headers: {
                "X-GMK-TOKEN": lanInfo.token,
              },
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
            err instanceof Error
              ? err
              : new Error("Connection failed.");
        }
      }

      throw lastError || new Error("Unable to connect to print service.");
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

  const loadJobs = useCallback(async (showError = true) => {
    if (!lanInfo) return;

    try {
      const result = await apiRequest("/api/print-jobs");
      const list: PrintJob[] = result.jobs || [];

      setJobs(list);

      setSelectedJobId((current) => {
        if (current && list.some((job) => job.jobId === current)) {
          return current;
        }

        return list[0]?.jobId || "";
      });

      setError("");
    } catch (err) {
      if (showError) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load print jobs."
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [apiRequest, lanInfo]);

  // LOAD CLOUD PENDING APPROVALS
  const loadPendingApprovals = useCallback(async () => {
    try {
      const bridge = (window as any).gmk;

      if (!bridge?.approvals?.listPending) return;

      const result = await bridge.approvals.listPending();

      if (!result?.success) {
        throw new Error(result?.message || "Unable to load pending approvals.");
      }

      setPendingApprovals(result.jobs || []);
    } catch (err) {
      console.error("Pending approvals error:", err);
    }
  }, []);

  // ACCEPT OR CANCEL APPROVAL
  const handleApproval = async (
    jobId: string,
    action: "accept" | "cancel"
  ) => {
    try {
      setApprovalAction(jobId);
      setError("");

      const bridge = (window as any).gmk;

      if (!bridge?.approvals) {
        throw new Error("Electron approval service unavailable.");
      }

      const result =
        action === "accept"
          ? await bridge.approvals.accept(jobId)
          : await bridge.approvals.cancel(jobId);

      if (!result?.success) {
        throw new Error(result?.message || "Approval action failed.");
      }

      await loadPendingApprovals();

      if (action === "accept") {
        await loadJobs(false);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Approval action failed."
      );
    } finally {
      setApprovalAction("");
    }
  };

  // INITIALIZE ELECTRON CONNECTION
  useEffect(() => {
    let mounted = true;

    async function initialize() {
      try {
        const bridge = (window as any).gmk;

        if (!bridge?.printers?.lanInfo) {
          throw new Error(
            "Electron bridge unavailable. Restart the application."
          );
        }

        const info: LanInfo = await bridge.printers.lanInfo();

        if (mounted) {
          setLanInfo(info);
        }
      } catch (err) {
        if (mounted) {
          setError(
            err instanceof Error
              ? err.message
              : "Initialization failed."
          );
          setLoading(false);
        }
      }
    }

    initialize();
    loadCloudConfig();

    return () => {
      mounted = false;
    };
  }, [loadCloudConfig]);

  // LIGHTWEIGHT POLLING
  useEffect(() => {
    if (!lanInfo) return;

    loadPrinters();
    loadJobs();
    loadPendingApprovals();

    const jobsTimer = setInterval(() => {
      loadJobs(false);
      loadPendingApprovals();
    }, 5000);

    const printersTimer = setInterval(() => {
      loadPrinters();
    }, 30000);

    return () => {
      clearInterval(jobsTimer);
      clearInterval(printersTimer);
    };
  }, [
    lanInfo,
    loadPrinters,
    loadJobs,
    loadPendingApprovals,
  ]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);

    await Promise.all([
      loadJobs(),
      loadPrinters(),
      loadPendingApprovals(),
    ]);

    setRefreshing(false);
  }, [loadJobs, loadPrinters, loadPendingApprovals]);

  const printingJobs = jobs.filter(
    (job) =>
      job.status === "printing" ||
      job.status === "downloading"
  );

  const queuedJobs = jobs.filter(
    (job) => job.status === "queued"
  );

  const completedJobs = jobs.filter(
    (job) => job.status === "completed"
  );

  const failedJobs = jobs.filter(
    (job) => job.status === "failed"
  );

  function formatDate(value: string) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Date unavailable";
    }

    return date.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  function getStatusStyle(status: string) {
    switch (status) {
      case "queued":
        return "bg-amber-100 text-amber-700";

      case "downloading":
        return "bg-purple-100 text-purple-700";

      case "printing":
        return "bg-blue-100 text-blue-700";

      case "completed":
        return "bg-green-100 text-green-700";

      case "failed":
        return "bg-red-100 text-red-700";

      default:
        return "bg-slate-100 text-slate-700";
    }
  }

  function getStatusLabel(status: string) {
    switch (status) {
      case "queued":
        return "Queued";
      case "downloading":
        return "Downloading";
      case "printing":
        return "Printing";
      case "completed":
        return "Completed";
      case "failed":
        return "Failed";
      default:
        return status;
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 p-3 sm:p-5 md:p-8">
      <div className="mx-auto max-w-5xl space-y-5">

        {/* HEADER */}
        <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Image
              src="/logo.png"
              alt="GMK TechGen Logo"
              width={58}
              height={58}
              priority
              className="h-14 w-14 rounded-lg object-contain"
            />

            <div>
              <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
                GMK SMART XEROX
              </h1>
              <p className="text-xs text-slate-500 sm:text-sm">
                Smart Print Shop Management
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-4 py-3">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                printers.length
                  ? "bg-green-500"
                  : "bg-red-500"
              }`}
            />

            <span className="text-sm font-medium text-slate-700">
              {printers.length
                ? "Printer Connected"
                : "No Printer Detected"}
            </span>
          </div>
        </header>

        {/* ERROR */}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* CLOUD CONFIGURATION */}
        <section className="rounded-2xl border border-blue-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Cloud Agent Configuration
              </h2>
              <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                Connect this shop PC to the GMK cloud printing system.
              </p>
            </div>

            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
              cloudStatus?.configured && cloudStatus.enabled
                ? "bg-green-100 text-green-700"
                : "bg-slate-100 text-slate-600"
            }`}>
              {cloudLoading
                ? "Checking..."
                : cloudStatus?.configured && cloudStatus.enabled
                  ? "Cloud Enabled"
                  : "Cloud Disabled"}
            </span>
          </div>

          {cloudLoading ? (
            <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              Loading cloud configuration...
            </p>
          ) : (
            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700">
                  Shop ID
                </label>
                <input
                  type="text"
                  value={cloudShopId}
                  onChange={(e) => setCloudShopId(e.target.value)}
                  placeholder="Enter your Shop UUID"
                  autoComplete="off"
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700">
                  Agent Token
                </label>
                <input
                  type="password"
                  value={cloudAgentToken}
                  onChange={(e) => setCloudAgentToken(e.target.value)}
                  placeholder={
                    cloudStatus?.tokenConfigured
                      ? "Enter token again to update configuration"
                      : "Enter Agent Token"
                  }
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none focus:border-blue-500"
                />
                <p className="mt-1 text-xs text-slate-400">
                  Token is stored by the Electron main process and is not displayed here.
                </p>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl bg-slate-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    Enable Cloud Agent
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Allow this shop PC to receive approved cloud print jobs.
                  </p>
                </div>

                <input
                  type="checkbox"
                  checked={cloudEnabled}
                  onChange={(e) => setCloudEnabled(e.target.checked)}
                  className="h-5 w-5 accent-blue-600"
                />
              </label>

              {cloudStatus?.configured && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                  <p>
                    Configuration: {cloudStatus.configured ? "Available" : "Not configured"}
                  </p>
                  <p className="mt-1">
                    Token: {cloudStatus.tokenConfigured ? "Saved" : "Not saved"}
                  </p>
                </div>
              )}

              {cloudError && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  {cloudError}
                </div>
              )}

              {cloudMessage && (
                <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                  {cloudMessage}
                </div>
              )}

              <button
                onClick={saveCloudConfig}
                disabled={cloudSaving}
                className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {cloudSaving ? "Saving..." : "Save Cloud Configuration"}
              </button>
            </div>
          )}
        </section>

        {/* DASHBOARD COUNTS */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500 sm:text-sm">Queued</p>
            <p className="mt-2 text-2xl font-bold text-amber-600">
              {queuedJobs.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500 sm:text-sm">Processing</p>
            <p className="mt-2 text-2xl font-bold text-blue-600">
              {printingJobs.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500 sm:text-sm">Completed</p>
            <p className="mt-2 text-2xl font-bold text-green-600">
              {completedJobs.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500 sm:text-sm">Failed</p>
            <p className="mt-2 text-2xl font-bold text-red-600">
              {failedJobs.length}
            </p>
          </div>
        </section>

        {/* PENDING APPROVALS */}
        <section className="rounded-2xl border border-amber-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Pending Approvals
              </h2>
              <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                Review customer print requests before printing.
              </p>
            </div>

            <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-700">
              {pendingApprovals.length}
            </span>
          </div>

          {pendingApprovals.length === 0 ? (
            <p className="mt-4 rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">
              No pending approvals.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {pendingApprovals.map((job) => (
                <div
                  key={job.jobId}
                  className="rounded-xl border border-slate-200 p-4"
                >
                  <p className="text-sm font-bold text-slate-800">
                    Job #{job.jobId.slice(0, 8)}
                  </p>

                  <div className="mt-3 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                    <span>Printer: {job.printerName || "Not assigned"}</span>
                    <span>Files: {job.totalFiles}</span>
                    <span>Copies: {job.copies}</span>
                    <span>{formatDate(job.createdAt)}</span>
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      onClick={() => handleApproval(job.jobId, "accept")}
                      disabled={approvalAction === job.jobId}
                      className="flex-1 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                    >
                      {approvalAction === job.jobId ? "Please wait..." : "Accept"}
                    </button>

                    <button
                      onClick={() => handleApproval(job.jobId, "cancel")}
                      disabled={approvalAction === job.jobId}
                      className="flex-1 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* PRINTER STATUS */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Printer Status
              </h2>
              <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                Printers connected to this shop PC
              </p>
            </div>
            <span className="text-2xl">🖨️</span>
          </div>

          {printers.length === 0 ? (
            <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              No printer connected. Connect your printer and refresh.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {printers.map((printer) => (
                <div
                  key={printer.name}
                  className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 sm:p-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-800">
                      {printer.displayName}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {printer.isDefault ? "Default Printer" : "Available Printer"}
                    </p>
                  </div>

                  <span className="shrink-0 rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-700">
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

        {/* PRINT JOBS */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Print Jobs
              </h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Incoming customer print requests
              </p>
            </div>

            <button
              onClick={refreshAll}
              disabled={refreshing}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              {refreshing ? "Refreshing..." : "↻ Refresh"}
            </button>
          </div>

          {loading ? (
            <p className="mt-5 rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
              Loading print jobs...
            </p>
          ) : jobs.length === 0 ? (
            <div className="mt-5 rounded-xl bg-slate-50 p-8 text-center">
              <div className="text-3xl">📄</div>
              <p className="mt-2 font-semibold text-slate-700">
                Waiting for print jobs
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Customer print requests will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              {jobs.map((job) => (
                <button
                  key={job.jobId}
                  onClick={() => setSelectedJobId(job.jobId)}
                  className={`w-full rounded-xl border p-4 text-left ${
                    selectedJobId === job.jobId
                      ? "border-blue-500 bg-blue-50"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800">
                      Job #{job.jobId.slice(0, 8)}
                    </span>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${getStatusStyle(job.status)}`}
                    >
                      {getStatusLabel(job.status)}
                    </span>
                  </div>

                  <div className="mt-3 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                    <span>Printer: {job.printerName || "Not assigned"}</span>
                    <span>Files: {job.completedFiles}/{job.totalFiles}</span>
                    <span>{formatDate(job.createdAt)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* SELECTED JOB DETAILS */}
        {selectedJob && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold text-slate-900">
              Selected Print Job
            </h2>

            <div className="mt-4 rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Job ID</p>
              <p className="mt-1 break-all text-sm font-semibold text-slate-800">
                {selectedJob.jobId}
              </p>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-slate-500">Print Status</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {getStatusLabel(selectedJob.status)}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-slate-500">Printer</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {selectedJob.printerName || "Not assigned"}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-slate-500">Files Completed</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {selectedJob.completedFiles} / {selectedJob.totalFiles}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-slate-500">Created</p>
                  <p className="mt-1 font-semibold text-slate-800">
                    {formatDate(selectedJob.createdAt)}
                  </p>
                </div>
              </div>

              {selectedJob.message && (
                <p className="mt-4 text-sm text-slate-600">
                  {selectedJob.message}
                </p>
              )}
            </div>
          </section>
        )}

        {/* FOOTER */}
        <footer className="pb-3 text-center text-xs text-slate-400">
          GMK TechGen IT Solutions
        </footer>
      </div>
    </main>
  );
}
