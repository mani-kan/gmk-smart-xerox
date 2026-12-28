
import { NextRequest, NextResponse } from "next/server";
import { Buffer } from "node:buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

async function authenticateAgent(request: NextRequest) {
  const shopId = request.headers.get("x-shop-id")?.trim();

  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  if (
    !shopId ||
    !/^[0-9a-f-]{36}$/i.test(shopId) ||
    !token
  ) {
    return null;
  }

  const { data, error } = await supabaseAdmin.storage
    .from(SUPABASE_BUCKET)
    .download(`shops/${shopId}.json`);

  if (error || !data) return null;

  try {
    const shop = JSON.parse(await data.text());

    if (
      shop.shopId !== shopId ||
      shop.active !== true ||
      shop.agentToken !== token
    ) {
      return null;
    }

    const expiryTime = shop.subscriptionExpiresAt
      ? new Date(shop.subscriptionExpiresAt).getTime()
      : 0;

    if (
      !Number.isFinite(expiryTime) ||
      expiryTime <= Date.now()
    ) {
      return null;
    }

    return shopId;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const shopId = await authenticateAgent(request);

    if (!shopId) {
      return jsonError(
        "Unauthorized or shop subscription expired.",
        403
      );
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return jsonError("Invalid JSON.", 400);
    }

    if (!Array.isArray(body?.printers)) {
      return jsonError("Invalid printers list.", 400);
    }

    if (body.printers.length > 30) {
      return jsonError("Maximum 30 printers allowed.", 400);
    }

    const printers = [];
    const seen = new Set<string>();

    for (const item of body.printers) {
      if (
        !item ||
        typeof item.name !== "string" ||
        typeof item.displayName !== "string"
      ) {
        return jsonError("Invalid printer details.", 400);
      }

      const name = item.name.trim();
      const displayName = item.displayName.trim();

      if (
        !name ||
        name.length > 300 ||
        !displayName ||
        displayName.length > 200 ||
        seen.has(name)
      ) {
        return jsonError("Invalid or duplicate printer.", 400);
      }

      seen.add(name);

      printers.push({
        name,
        displayName,
        isDefault: item.isDefault === true,
      });
    }

    const printerData = {
      shopId,
      printers,
      updatedAt: new Date().toISOString(),
    };

    const { error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(
        `shops/${shopId}/printers.json`,
        Buffer.from(JSON.stringify(printerData)),
        {
          contentType: "application/json",
          upsert: true,
        }
      );

    if (error) throw error;

    return NextResponse.json({
      success: true,
      count: printers.length,
      message: "Printers synchronized.",
    });
  } catch (error) {
    console.error("Printer sync error:", error);

    return jsonError("Could not sync printers.", 500);
  }
}
