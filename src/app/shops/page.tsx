
"use client";

import { useState } from "react";
import QRCode from "qrcode";

type ShopResult = {
  shopId: string;
  shopName: string;
  agentToken: string;
  uploadUrl: string;
  subscriptionExpiresAt?: string;
};

type ShopRecord = {
  shopId: string;
  shopName: string;
  agentToken: string;
  active: boolean;
  createdAt: string;
  uploadUrl: string;
  subscriptionStartAt: string;
  subscriptionExpiresAt: string;
  subscriptionStatus: "active" | "expired" | "suspended";
};

export default function ShopsPage() {
  const [shopName, setShopName] = useState("");
  const [adminToken, setAdminToken] = useState("");

  const [shop, setShop] = useState<ShopResult | null>(null);
  const [qrImage, setQrImage] = useState("");

  const [shops, setShops] = useState<ShopRecord[]>([]);
  const [search, setSearch] = useState("");

  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState("");

  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [listMessage, setListMessage] = useState("");

  const [visibleTokens, setVisibleTokens] = useState<string[]>([]);

  const [selectedQR, setSelectedQR] = useState<{
    shopName: string;
    shopId: string;
    image: string;
  } | null>(null);

  async function loadShops() {
    if (!adminToken.trim()) {
      setListError("Enter Admin Token first.");
      return;
    }

    setListLoading(true);
    setListError("");

    try {
      const response = await fetch("/api/shops", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${adminToken.trim()}`,
        },
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to load shops.");
      }

      if (!Array.isArray(data.shops)) {
        throw new Error("Invalid shops data received.");
      }

      const validShops: ShopRecord[] = data.shops
        .filter((item: any) => item && item.shopId)
        .map((item: any) => ({
          shopId: item.shopId,
          shopName: item.shopName || "Unnamed Shop",
          agentToken: item.agentToken || "",
          active: item.active === true,
          createdAt: item.createdAt || "",
          uploadUrl: item.uploadUrl || "",
          subscriptionStartAt: item.subscriptionStartAt || "",
          subscriptionExpiresAt: item.subscriptionExpiresAt || "",
          subscriptionStatus: item.subscriptionStatus || "expired",
        }));

      setShops(validShops);
    } catch (err) {
      setShops([]);
      setListError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setListLoading(false);
    }
  }

  async function createShop() {
    if (!shopName.trim() || !adminToken.trim()) {
      setError("Shop Name and Admin Token are required.");
      return;
    }

    setLoading(true);
    setError("");
    setShop(null);
    setQrImage("");

    try {
      const response = await fetch("/api/shops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken.trim()}`,
        },
        body: JSON.stringify({
          shopName: shopName.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Shop creation failed.");
      }

      const qr = await QRCode.toDataURL(data.uploadUrl, {
        width: 500,
        margin: 3,
        errorCorrectionLevel: "H",
      });

      setShop(data);
      setQrImage(qr);
      setShopName("");

      await loadShops();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  async function updateSubscription(
    shopId: string,
    action: "activate" | "suspend",
    durationDays?: number
  ) {
    if (!adminToken.trim()) {
      setListError("Enter Admin Token first.");
      return;
    }

    const confirmation =
      action === "suspend"
        ? "Are you sure you want to suspend this shop?"
        : `Activate this shop for ${durationDays} days?`;

    if (!window.confirm(confirmation)) return;

    setActionLoading(shopId);
    setListError("");
    setListMessage("");

    try {
      const response = await fetch("/api/shops", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken.trim()}`,
        },
        body: JSON.stringify({
          shopId,
          action,
          durationDays,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Subscription update failed.");
      }

      setListMessage(data.message || "Subscription updated successfully.");

      await loadShops();
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setActionLoading("");
    }
  }

  async function showShopQR(item: ShopRecord) {
    if (!item.uploadUrl) {
      setListError("Upload URL is missing for this shop.");
      return;
    }

    try {
      const image = await QRCode.toDataURL(item.uploadUrl, {
        width: 700,
        margin: 3,
        errorCorrectionLevel: "H",
      });

      setSelectedQR({
        shopName: item.shopName,
        shopId: item.shopId,
        image,
      });
    } catch {
      setListError("Unable to generate QR code.");
    }
  }

  function downloadQR() {
    if (!qrImage || !shop) return;

    const link = document.createElement("a");
    link.href = qrImage;
    link.download = `${shop.shopName.replace(/[^a-z0-9]/gi, "_")}_QR.png`;
    link.click();
  }

  function downloadSelectedQR() {
    if (!selectedQR) return;

    const link = document.createElement("a");
    link.href = selectedQR.image;
    link.download = `${selectedQR.shopName.replace(/[^a-z0-9]/gi, "_")}_QR.png`;
    link.click();
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      alert("Copied successfully.");
    } catch {
      setListError("Unable to copy. Please copy manually.");
    }
  }

  function toggleToken(shopId: string) {
    setVisibleTokens((current) =>
      current.includes(shopId)
        ? current.filter((id) => id !== shopId)
        : [...current, shopId]
    );
  }

  function formatDate(value: string) {
    if (!value) return "Not available";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "Not available";

    return date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  const filteredShops = shops.filter((item) => {
    const query = search.toLowerCase().trim();

    return (
      item.shopName.toLowerCase().includes(query) ||
      item.shopId.toLowerCase().includes(query)
    );
  });

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">

        <header>
          <h1 className="text-3xl font-bold text-slate-900">
            GMK SMART XEROX
          </h1>
          <p className="mt-1 text-slate-600">
            Super Admin – Shop & Subscription Management
          </p>
        </header>

        {/* Admin Token */}
        <section className="rounded-xl border bg-white p-6 shadow-sm">
          <label className="mb-2 block font-semibold">
            GMK Admin Token
          </label>

          <input
            type="password"
            value={adminToken}
            onChange={(e) => setAdminToken(e.target.value)}
            placeholder="Enter GMK Admin Token"
            className="w-full rounded-lg border p-3 outline-blue-500"
          />

          <p className="mt-2 text-xs text-slate-500">
            Admin Token is required to create and manage shops.
          </p>
        </section>

        {/* Create Shop */}
        <section className="rounded-xl border bg-white p-6 shadow-sm">
          <h2 className="mb-5 text-xl font-semibold">
            Register New Shop
          </h2>

          <div className="space-y-4">
            <div>
              <label className="mb-1 block font-medium">
                Shop Name
              </label>

              <input
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="Enter shop name"
                className="w-full rounded-lg border p-3 outline-blue-500"
              />
            </div>

            <button
              onClick={createShop}
              disabled={loading}
              className="w-full rounded-lg bg-blue-600 p-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {loading ? "Creating Shop..." : "Create Shop"}
            </button>

            {error && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
        </section>

        {/* Newly Created Shop */}
        {shop && (
          <section className="space-y-5 rounded-xl border bg-white p-6 shadow-sm">
            <div className="text-center">
              <p className="text-sm font-medium text-green-600">
                Shop Registered Successfully
              </p>

              <h2 className="mt-1 text-2xl font-bold">
                {shop.shopName}
              </h2>

              <p className="mt-2 text-sm text-slate-600">
                Free Trial Expiry: {formatDate(shop.subscriptionExpiresAt || "")}
              </p>
            </div>

            {qrImage && (
              <div className="flex flex-col items-center gap-3">
                <div className="rounded-xl border bg-white p-3">
                  <img
                    src={qrImage}
                    alt="Shop Upload QR Code"
                    className="h-64 w-64"
                  />
                </div>

                <button
                  onClick={downloadQR}
                  className="rounded-lg bg-green-600 px-6 py-3 font-semibold text-white"
                >
                  Download QR Code
                </button>
              </div>
            )}

            <div className="space-y-3">
              {[
                ["Shop ID", shop.shopId],
                ["Agent Token", shop.agentToken],
                ["Upload URL", shop.uploadUrl],
              ].map(([label, value]) => (
                <div key={label}>
                  <label className="mb-1 block text-sm font-semibold">
                    {label}
                  </label>

                  <div className="flex gap-2">
                    <input
                      readOnly
                      type={label === "Agent Token" ? "password" : "text"}
                      value={value}
                      className="min-w-0 flex-1 rounded-lg border bg-slate-50 p-2 text-sm"
                    />

                    <button
                      onClick={() => copyText(value)}
                      className="rounded-lg bg-slate-800 px-3 text-sm text-white"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Keep the Agent Token confidential. Configure it on the respective shop PC only.
            </p>
          </section>
        )}

        {/* All Shops */}
        <section className="space-y-5 rounded-xl border bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">
                All Registered Shops
              </h2>

              <p className="text-sm text-slate-500">
                Total Shops: {shops.length}
              </p>
            </div>

            <button
              onClick={loadShops}
              disabled={listLoading}
              className="rounded-lg bg-blue-600 px-5 py-2 font-semibold text-white disabled:opacity-50"
            >
              {listLoading ? "Loading..." : "Refresh Shops"}
            </button>
          </div>

          {listError && (
            <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {listError}
            </p>
          )}

          {listMessage && (
            <p className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
              {listMessage}
            </p>
          )}

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Shop Name or Shop ID..."
            className="w-full rounded-lg border p-3 outline-blue-500"
          />

          {listLoading ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-slate-500">
              Loading registered shops...
            </div>
          ) : filteredShops.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-slate-500">
              {shops.length === 0
                ? "No shop records are available to display."
                : "No matching shops found."}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredShops.map((item) => (
                <div
                  key={item.shopId}
                  className="space-y-4 rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold">
                        {item.shopName}
                      </h3>

                      <p className="text-xs text-slate-500">
                        Created: {formatDate(item.createdAt)}
                      </p>
                    </div>

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        item.subscriptionStatus === "active"
                          ? "bg-green-100 text-green-700"
                          : item.subscriptionStatus === "expired"
                          ? "bg-red-100 text-red-700"
                          : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {item.subscriptionStatus.toUpperCase()}
                    </span>
                  </div>

                  {/* Subscription Details */}
                  <div className="grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
                    <div>
                      <p className="text-xs text-slate-500">
                        Subscription Start
                      </p>
                      <p className="font-semibold">
                        {formatDate(item.subscriptionStartAt)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">
                        Subscription Expiry
                      </p>
                      <p className="font-semibold">
                        {formatDate(item.subscriptionExpiresAt)}
                      </p>
                    </div>
                  </div>

                  {/* Subscription Controls */}
                  <div className="space-y-2">
                    <p className="text-sm font-semibold">
                      Subscription Management
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={actionLoading === item.shopId}
                        onClick={() =>
                          updateSubscription(item.shopId, "activate", 30)
                        }
                        className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {actionLoading === item.shopId
                          ? "Please wait..."
                          : "Activate +30 Days"}
                      </button>

                      <button
                        disabled={actionLoading === item.shopId}
                        onClick={() =>
                          updateSubscription(item.shopId, "activate", 365)
                        }
                        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        Activate +1 Year
                      </button>

                      {item.active && (
                        <button
                          disabled={actionLoading === item.shopId}
                          onClick={() =>
                            updateSubscription(item.shopId, "suspend")
                          }
                          className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          Suspend Shop
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Agent Token */}
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">
                      Agent Token
                    </label>

                    <div className="flex gap-2">
                      <input
                        readOnly
                        type={visibleTokens.includes(item.shopId) ? "text" : "password"}
                        value={item.agentToken}
                        placeholder="Agent Token unavailable from API"
                        className="min-w-0 flex-1 rounded-lg border bg-slate-50 p-2 text-xs"
                      />

                      <button
                        onClick={() => toggleToken(item.shopId)}
                        disabled={!item.agentToken}
                        className="rounded-lg bg-slate-600 px-3 text-xs text-white disabled:opacity-50"
                      >
                        {visibleTokens.includes(item.shopId) ? "Hide" : "Show"}
                      </button>

                      <button
                        onClick={() => copyText(item.agentToken)}
                        disabled={!item.agentToken}
                        className="rounded-lg bg-slate-800 px-3 text-xs text-white disabled:opacity-50"
                      >
                        Copy
                      </button>
                    </div>

                    {!item.agentToken && (
                      <p className="mt-1 text-xs text-amber-700">
                        Agent Token was not returned by the Shops API.
                      </p>
                    )}
                  </div>

                  {/* Shop ID */}
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">
                      Shop ID
                    </label>

                    <div className="flex gap-2">
                      <input
                        readOnly
                        value={item.shopId}
                        className="min-w-0 flex-1 rounded-lg border bg-slate-50 p-2 text-xs"
                      />

                      <button
                        onClick={() => copyText(item.shopId)}
                        className="rounded-lg bg-slate-800 px-3 text-xs text-white"
                      >
                        Copy
                      </button>
                    </div>
                  </div>

                  {/* Upload URL */}
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">
                      Customer Upload URL
                    </label>

                    <div className="flex gap-2">
                      <input
                        readOnly
                        value={item.uploadUrl}
                        className="min-w-0 flex-1 rounded-lg border bg-slate-50 p-2 text-xs"
                      />

                      <button
                        onClick={() => copyText(item.uploadUrl)}
                        className="rounded-lg bg-slate-800 px-3 text-xs text-white"
                      >
                        Copy URL
                      </button>
                    </div>
                  </div>

                  <button
                    onClick={() => showShopQR(item)}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"
                  >
                    View QR Code
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* QR Preview */}
        {selectedQR && (
          <section className="rounded-xl border bg-white p-6 text-center shadow-sm">
            <h2 className="text-xl font-bold">
              {selectedQR.shopName}
            </h2>

            <p className="mt-1 break-all text-xs text-slate-500">
              {selectedQR.shopId}
            </p>

            <img
              src={selectedQR.image}
              alt="Shop QR Code"
              className="mx-auto my-4 w-72 max-w-full"
            />

            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={downloadSelectedQR}
                className="rounded-lg bg-green-600 px-5 py-3 font-semibold text-white"
              >
                Download QR PNG
              </button>

              <button
                onClick={() => setSelectedQR(null)}
                className="rounded-lg bg-slate-700 px-5 py-3 font-semibold text-white"
              >
                Close
              </button>
            </div>
          </section>
        )}

      </div>
    </main>
  );
}
