
import { NextResponse } from "next/server";
import {
  supabaseAdmin,
  SUPABASE_BUCKET,
} from "@/lib/supabaseAdmin";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  try {
    const { shopId } = await context.params;

    if (!UUID_REGEX.test(shopId)) {
      return NextResponse.json(
        { success: false, message: "Invalid shop ID." },
        { status: 400 }
      );
    }

    const { data: shopFile, error: shopError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}.json`);

    if (shopError || !shopFile) {
      return NextResponse.json(
        { success: false, message: "Shop not found." },
        { status: 404 }
      );
    }

    let shop;

    try {
      shop = JSON.parse(await shopFile.text());
    } catch {
      return NextResponse.json(
        { success: false, message: "Invalid shop configuration." },
        { status: 500 }
      );
    }

    if (shop.shopId !== shopId || shop.active !== true) {
      return NextResponse.json(
        { success: false, message: "Shop is inactive or suspended." },
        { status: 403 }
      );
    }

    const expiryTime = shop.subscriptionExpiresAt
      ? new Date(shop.subscriptionExpiresAt).getTime()
      : 0;

    if (
      !Number.isFinite(expiryTime) ||
      expiryTime <= Date.now()
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Shop subscription expired. Please contact the shop owner.",
        },
        { status: 403 }
      );
    }

    const { data: printerFile, error: printerError } =
      await supabaseAdmin.storage
        .from(SUPABASE_BUCKET)
        .download(`shops/${shopId}/printers.json`);

    if (printerError || !printerFile) {
      return NextResponse.json({
        success: true,
        printers: [],
        message: "No printers are currently available.",
      });
    }

    let printerData;

    try {
      printerData = JSON.parse(await printerFile.text());
    } catch {
      return NextResponse.json(
        { success: false, message: "Invalid printer data." },
        { status: 500 }
      );
    }

    if (
      printerData.shopId !== shopId ||
      !Array.isArray(printerData.printers)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid printer data." },
        { status: 500 }
      );
    }

    const printers = printerData.printers
      .filter(
        (printer: any) =>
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
      }));

    return NextResponse.json({
      success: true,
      printers,
    });
  } catch (error) {
    console.error("Shop printer list error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to load shop printers." },
      { status: 500 }
    );
  }
}
