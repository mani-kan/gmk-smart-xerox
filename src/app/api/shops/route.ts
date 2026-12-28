
import { NextResponse } from "next/server";
import { randomUUID, randomBytes } from "crypto";
import { Buffer } from "buffer";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UPLOAD_BASE_URL =
  "https://gmk-smart-xerox-omega.vercel.app/upload?shop=";

const TRIAL_DAYS = 30;

function isAdmin(request: Request) {
  const adminToken = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  const expectedToken = process.env.GMK_ADMIN_TOKEN?.trim();

  return Boolean(
    expectedToken &&
    adminToken &&
    adminToken === expectedToken
  );
}

function getSubscriptionStatus(shop: any) {
  if (shop.active !== true) return "suspended";

  const expiry = shop.subscriptionExpiresAt
    ? new Date(shop.subscriptionExpiresAt).getTime()
    : 0;

  if (!expiry || !Number.isFinite(expiry)) return "expired";

  return expiry <= Date.now() ? "expired" : "active";
}

// GET: List all shops
export async function GET(request: Request) {
  try {
    if (!isAdmin(request)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    const shops: any[] = [];

    let offset = 0;
    const limit = 100;

    while (true) {
      const { data, error } = await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .list("shops", {
          limit,
          offset,
          sortBy: { column: "name", order: "asc" },
        });

      if (error) throw error;

      if (!data || data.length === 0) break;

      for (const file of data) {
        if (!file.name.endsWith(".json")) continue;

        const shopId = file.name.replace(/\.json$/, "");

        const { data: fileData, error: downloadError } =
          await supabaseAdmin.storage
            .from(SUPABASE_BUCKET)
            .download(`shops/${file.name}`);

        if (downloadError || !fileData) {
          console.error("Shop read error:", file.name, downloadError);
          continue;
        }

        const shop = JSON.parse(await fileData.text());

        if (shop.shopId !== shopId) continue;

        shops.push({
          shopId: shop.shopId,
          shopName: shop.shopName || "Unnamed Shop",
          active: shop.active === true,
          createdAt: shop.createdAt || "",
          uploadUrl: `${UPLOAD_BASE_URL}${shop.shopId}`,
          subscriptionStartAt: shop.subscriptionStartAt || shop.createdAt || "",
          subscriptionExpiresAt: shop.subscriptionExpiresAt || "",
          subscriptionStatus: getSubscriptionStatus(shop),
        });
      }

      if (data.length < limit) break;
      offset += limit;
    }

    return NextResponse.json({
      success: true,
      total: shops.length,
      shops,
    });
  } catch (error) {
    console.error("Shop list error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to load shops." },
      { status: 500 }
    );
  }
}

// POST: Create a new shop with 30-day free trial
export async function POST(request: Request) {
  try {
    if (!isAdmin(request)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await request.json();
    const shopName = String(body.shopName || "").trim();

    if (!shopName) {
      return NextResponse.json(
        { success: false, message: "Shop name is required." },
        { status: 400 }
      );
    }

    const now = new Date();
    const expiry = new Date(now);
    expiry.setDate(expiry.getDate() + TRIAL_DAYS);

    const shopId = randomUUID();
    const agentToken = randomBytes(32).toString("hex");

    const shop = {
      shopId,
      shopName,
      agentToken,
      active: true,
      createdAt: now.toISOString(),
      subscriptionStartAt: now.toISOString(),
      subscriptionExpiresAt: expiry.toISOString(),
      subscriptionPlan: "trial",
    };

    const path = `shops/${shopId}.json`;

    const { error } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(path, Buffer.from(JSON.stringify(shop)), {
        contentType: "application/json",
        upsert: false,
      });

    if (error) throw error;

    const uploadUrl = `${UPLOAD_BASE_URL}${shopId}`;

    return NextResponse.json({
      success: true,
      shopId,
      shopName,
      agentToken,
      uploadUrl,
      subscriptionStartAt: shop.subscriptionStartAt,
      subscriptionExpiresAt: shop.subscriptionExpiresAt,
      subscriptionStatus: "active",
      message: "Shop registered with 30-day free trial.",
    });
  } catch (error) {
    console.error("Shop registration error:", error);

    return NextResponse.json(
      { success: false, message: "Shop registration failed." },
      { status: 500 }
    );
  }
}

// PATCH: Manually extend subscription or suspend/resume shop
export async function PATCH(request: Request) {
  try {
    if (!isAdmin(request)) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await request.json();

    const shopId = String(body.shopId || "").trim();
    const action = String(body.action || "").trim();

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shopId)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid Shop ID." },
        { status: 400 }
      );
    }

    const path = `shops/${shopId}.json`;

    const { data: fileData, error: downloadError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(path);

    if (downloadError || !fileData) {
      return NextResponse.json(
        { success: false, message: "Shop not found." },
        { status: 404 }
      );
    }

    const shop = JSON.parse(await fileData.text());

    if (shop.shopId !== shopId) {
      return NextResponse.json(
        { success: false, message: "Shop verification failed." },
        { status: 400 }
      );
    }

    if (action === "suspend") {
      shop.active = false;
    } else if (action === "activate") {
      const durationDays = Number(body.durationDays);

      if (![30, 365].includes(durationDays)) {
        return NextResponse.json(
          { success: false, message: "Choose 30 or 365 days." },
          { status: 400 }
        );
      }

      const now = new Date();

      const currentExpiry = shop.subscriptionExpiresAt
        ? new Date(shop.subscriptionExpiresAt)
        : now;

      const baseDate =
        currentExpiry.getTime() > now.getTime()
          ? currentExpiry
          : now;

      const newExpiry = new Date(baseDate);
      newExpiry.setDate(newExpiry.getDate() + durationDays);

      shop.active = true;
      shop.subscriptionExpiresAt = newExpiry.toISOString();
      shop.subscriptionStartAt =
        shop.subscriptionStartAt || now.toISOString();
      shop.subscriptionPlan =
        durationDays === 30 ? "monthly" : "yearly";
      shop.lastActivatedAt = now.toISOString();
    } else {
      return NextResponse.json(
        { success: false, message: "Invalid action." },
        { status: 400 }
      );
    }

    shop.updatedAt = new Date().toISOString();

    const { error: uploadError } = await supabaseAdmin.storage
      .from(SUPABASE_BUCKET)
      .upload(path, Buffer.from(JSON.stringify(shop)), {
        contentType: "application/json",
        upsert: true,
      });

    if (uploadError) throw uploadError;

    return NextResponse.json({
      success: true,
      shopId,
      active: shop.active,
      subscriptionExpiresAt: shop.subscriptionExpiresAt || "",
      subscriptionStatus: getSubscriptionStatus(shop),
      message:
        action === "suspend"
          ? "Shop suspended successfully."
          : "Subscription activated/extended successfully.",
    });
  } catch (error) {
    console.error("Shop subscription update error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to update shop subscription." },
      { status: 500 }
    );
  }
}
