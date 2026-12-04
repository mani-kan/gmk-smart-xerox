
"use client";

import { useEffect, useState } from "react";

type Customer = {
  id: number;
  name: string;
  mobile: string | null;
};

type SavedOrder = {
  id: number;
  order_number: string;
};

declare global {
  interface Window {
    gmk: {
      customers: {
        list: (search: string) => Promise<Customer[]>;
      };
      orders: {
        create: (data: {
          customerId: number | null;
          subtotalPaise: number;
          taxPaise: number;
          totalPaise: number;
        }) => Promise<{
          success: boolean;
          order: SavedOrder;
        }>;
      };
      documents: {
        save: (data: {
          orderId: number;
          fileName: string;
          buffer: Uint8Array;
        }) => Promise<{
          success: boolean;
          document: { id: number };
        }>;
      };
    };
  }
}

export default function NewOrderPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [colorMode, setColorMode] = useState("bw");
  const [sides, setSides] = useState("single");
  const [paperSize, setPaperSize] = useState("A4");
  const [copies, setCopies] = useState(1);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [createdOrder, setCreatedOrder] = useState("");

  useEffect(() => {
    window.gmk.customers.list("").then(setCustomers).catch((error) => {
      setMessage(error.message || "Customers loading failed.");
    });
  }, []);

  function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    const allowed = [".pdf", ".jpg", ".jpeg", ".png"];

    const valid = selected.filter((file) => {
      const extension = file.name
        .slice(file.name.lastIndexOf("."))
        .toLowerCase();

      return allowed.includes(extension) && file.size <= 50 * 1024 * 1024;
    });

    if (valid.length !== selected.length) {
      setMessage("Only PDF/JPG/PNG files up to 50 MB are allowed.");
    } else {
      setMessage("");
    }

    setFiles((previous) => [...previous, ...valid]);
    event.target.value = "";
  }

  function removeFile(index: number) {
    setFiles((previous) => previous.filter((_, i) => i !== index));
  }

  async function createNewOrder() {
    if (files.length === 0) {
      setMessage("Please select at least one document.");
      return;
    }

    if (!Number.isInteger(copies) || copies < 1 || copies > 500) {
      setMessage("Copies must be between 1 and 500.");
      return;
    }

    setLoading(true);
    setMessage("");
    setCreatedOrder("");

    try {
      const result = await window.gmk.orders.create({
        customerId: customerId ? Number(customerId) : null,
        subtotalPaise: 0,
        taxPaise: 0,
        totalPaise: 0
      });

      if (!result?.success || !result.order?.id) {
        throw new Error("Order creation failed.");
      }

      for (const file of files) {
        const buffer = new Uint8Array(await file.arrayBuffer());

        await window.gmk.documents.save({
          orderId: result.order.id,
          fileName: file.name,
          buffer
        });
      }

      setCreatedOrder(result.order.order_number);
      setMessage("Order and documents saved successfully.");
      setFiles([]);
      setCustomerId("");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6 text-slate-900">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Create New Order</h1>
          <p className="mt-1 text-sm text-slate-500">
            Add customer details and upload print documents.
          </p>
        </div>

        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold">Customer Details</h2>

          <label className="mb-2 block text-sm font-medium">
            Select Customer
          </label>

          <select
            value={customerId}
            onChange={(event) => setCustomerId(event.target.value)}
            className="w-full rounded-lg border p-3 outline-none focus:border-blue-500"
          >
            <option value="">Walk-in Customer</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name} {customer.mobile ? `- ${customer.mobile}` : ""}
              </option>
            ))}
          </select>
        </section>

        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold">Upload Documents</h2>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 p-10 text-center hover:border-blue-500">
            <span className="text-3xl">📄</span>
            <span className="mt-3 font-medium">
              Click to select PDF or Images
            </span>
            <span className="mt-1 text-sm text-slate-500">
              Multiple files supported · Maximum 50 MB per file
            </span>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              multiple
              onChange={handleFiles}
              className="hidden"
            />
          </label>

          {files.length > 0 && (
            <div className="mt-4 space-y-2">
              {files.map((file, index) => (
                <div
                  key={`${file.name}-${index}`}
                  className="flex items-center justify-between rounded-lg bg-slate-50 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-slate-500">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>

                  <button
                    onClick={() => removeFile(index)}
                    className="ml-3 rounded px-3 py-1 text-sm text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-semibold">Print Settings</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-sm font-medium">
                Print Mode
              </label>
              <select
                value={colorMode}
                onChange={(event) => setColorMode(event.target.value)}
                className="w-full rounded-lg border p-3"
              >
                <option value="bw">Black & White</option>
                <option value="color">Color</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">
                Printing Sides
              </label>
              <select
                value={sides}
                onChange={(event) => setSides(event.target.value)}
                className="w-full rounded-lg border p-3"
              >
                <option value="single">Single Side</option>
                <option value="double">Double Side (Manual)</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">
                Paper Size
              </label>
              <select
                value={paperSize}
                onChange={(event) => setPaperSize(event.target.value)}
                className="w-full rounded-lg border p-3"
              >
                <option value="A4">A4</option>
                <option value="A5">A5</option>
                <option value="A3">A3</option>
                <option value="Letter">Letter</option>
                <option value="Legal">Legal</option>
              </select>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">
                Copies
              </label>
              <input
                type="number"
                min="1"
                max="500"
                value={copies}
                onChange={(event) => setCopies(Number(event.target.value))}
                className="w-full rounded-lg border p-3"
              />
            </div>
          </div>
        </section>

        {message && (
          <div className="rounded-lg bg-blue-50 p-4 text-sm text-blue-800">
            {message}
          </div>
        )}

        {createdOrder && (
          <div className="rounded-lg bg-green-50 p-4 text-sm text-green-800">
            Order Number: <strong>{createdOrder}</strong>
          </div>
        )}

        <button
          onClick={createNewOrder}
          disabled={loading || files.length === 0}
          className="w-full rounded-lg bg-blue-600 p-4 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {loading ? "Saving Order & Documents..." : "Create Order"}
        </button>
      </div>
    </main>
  );
}
