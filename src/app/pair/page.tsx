
"use client";

import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

type LanInfo = {
  port: number;
  token: string;
  addresses: string[];
};

export default function PairPage() {
  const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
  const [selectedIP, setSelectedIP] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadConnection() {
      try {
        const bridge = (window as any).gmk;

        if (!bridge?.printers?.lanInfo) {
          throw new Error("Electron connection unavailable.");
        }

        const info: LanInfo = await bridge.printers.lanInfo();

        if (!info.addresses?.length) {
          throw new Error("No active Wi-Fi/LAN connection found.");
        }

        setLanInfo(info);
        setSelectedIP(info.addresses[0]);
      } catch (err: any) {
        setError(err.message || "Unable to load LAN connection.");
      } finally {
        setLoading(false);
      }
    }

    loadConnection();
  }, []);

  const customerUrl =
    lanInfo && selectedIP
      ? `http://${selectedIP}:3000/upload?lanToken=${encodeURIComponent(
          lanInfo.token
        )}&lanPort=${lanInfo.port}`
      : "";

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(customerUrl);
      alert("Customer URL copied!");
    } catch {
      alert("Unable to copy URL.");
    }
  }

  return (
    <main className="min-h-screen bg-slate-100 p-6 flex items-center justify-center">
      <div className="w-full max-w-3xl bg-white rounded-3xl shadow-xl p-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-slate-900">
            GMK SMART XEROX
          </h1>
          <p className="text-slate-500 mt-2">
            Customer Mobile Connection
          </p>
        </div>

        {loading ? (
          <p className="text-center py-12">Connecting to LAN service...</p>
        ) : error ? (
          <div className="bg-red-50 text-red-700 p-5 rounded-xl text-center">
            {error}
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-8 items-center">
            <div className="flex flex-col items-center">
              <div className="bg-white border rounded-2xl p-5">
                {customerUrl && (
                  <QRCodeSVG
                    value={customerUrl}
                    size={240}
                    level="H"
                    includeMargin
                  />
                )}
              </div>

              <p className="font-semibold mt-5 text-slate-800">
                Scan QR to Upload Documents
              </p>
              <p className="text-sm text-slate-500 mt-1">
                Connect your phone to the shop Wi-Fi first.
              </p>
            </div>

            <div className="space-y-5">
              <div>
                <label className="text-sm font-semibold text-slate-600">
                  Shop Network IP
                </label>

                <select
                  value={selectedIP}
                  onChange={(e) => setSelectedIP(e.target.value)}
                  className="w-full mt-2 border rounded-xl p-3"
                >
                  {lanInfo?.addresses.map((ip) => (
                    <option key={ip} value={ip}>
                      {ip}
                    </option>
                  ))}
                </select>
              </div>

              <div className="bg-slate-50 rounded-xl p-4">
                <p className="text-sm text-slate-500 mb-2">
                  Customer URL
                </p>
                <p className="text-sm break-all text-slate-800">
                  {customerUrl}
                </p>
                <button
                  onClick={copyUrl}
                  className="mt-3 bg-blue-600 text-white px-4 py-2 rounded-lg"
                >
                  Copy Customer URL
                </button>
              </div>

              <div className="bg-green-50 text-green-800 rounded-xl p-4 text-sm">
                <p className="font-semibold">Connection Instructions</p>
                <p className="mt-2">
                  1. Connect customer phone to shop Wi-Fi.
                </p>
                <p>2. Scan the QR code.</p>
                <p>3. Upload PDF or images.</p>
                <p>4. Select printer and submit print request.</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
