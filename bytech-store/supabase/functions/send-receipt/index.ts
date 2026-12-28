import { createClient } from "npm:@supabase/supabase-js@^2";
import { corsHeaders as sdkCorsHeaders } from "npm:@supabase/supabase-js@^2/cors";

// Supabase SDK mantiene actualizada la lista de encabezados CORS permitidos.
// Se conservan los métodos explícitos necesarios para el preflight del navegador.
const corsHeaders = {
  ...sdkCorsHeaders,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function cleanText(value: unknown, maxLength = 160): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character] ?? character));
}

function safeAmount(value: unknown): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : 0;
}

function crc(value: number): string {
  return new Intl.NumberFormat("es-CR", {
    style: "currency", currency: "CRC", maximumFractionDigits: 0,
  }).format(value);
}

function localDate(value: unknown): string {
  const date = new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-CR", {
    dateStyle: "long", timeZone: "America/Costa_Rica",
  }).format(date);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Método no permitido." }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization) return jsonResponse({ error: "Se requiere iniciar sesión." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const fromEmail = Deno.env.get("RECEIPT_FROM_EMAIL");
    if (!supabaseUrl || !anonKey) return jsonResponse({ error: "Falta la configuración de Supabase en la función." }, 500);
    if (!resendApiKey || !fromEmail) {
      return jsonResponse({ error: "El envío de correo aún no está configurado. Agregá RESEND_API_KEY y RECEIPT_FROM_EMAIL en los secretos de la función." }, 503);
    }

    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const accessToken = authorization.replace(/^Bearer\s+/i, "");
    const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !userData.user) return jsonResponse({ error: "La sesión no es válida. Volvé a iniciar sesión en Bytech." }, 401);

    const { data: adminRecord, error: adminError } = await supabase
      .from("admin_users")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (adminError || !adminRecord) return jsonResponse({ error: "No tenés permisos para enviar comprobantes." }, 403);

    const body = await request.json();
    const recipient = cleanText(body?.recipient, 180);
    const customerName = cleanText(body?.customerName || "Cliente", 120);
    const receiptNumber = cleanText(body?.receiptNumber, 40);
    const filename = cleanText(body?.filename || "Bytech-comprobante.pdf", 100).replace(/[^a-zA-Z0-9._-]/g, "-");
    const pdfBase64 = String(body?.pdfBase64 ?? "");
    const paymentMethod = cleanText(body?.paymentMethod || "No especificado", 80);
    const dateLabel = localDate(body?.createdAt);
    const subtotal = safeAmount(body?.subtotal);
    const discountTotal = safeAmount(body?.discountTotal);
    const shippingIncluded = Boolean(body?.shippingIncluded);
    const shippingCost = shippingIncluded ? safeAmount(body?.shippingCost) : 0;
    const total = safeAmount(body?.total);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return jsonResponse({ error: "El correo del cliente no es válido." }, 400);
    if (!receiptNumber || !pdfBase64) return jsonResponse({ error: "Faltan el número de comprobante o el PDF adjunto." }, 400);
    if (pdfBase64.length > 7_000_000) return jsonResponse({ error: "El PDF supera el tamaño máximo permitido para el envío." }, 413);
    if (!/^[A-Za-z0-9+/=]+$/.test(pdfBase64)) return jsonResponse({ error: "El archivo PDF no tiene un formato válido." }, 400);

    const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 50) : [];
    const items = rawItems.map((item: Record<string, unknown>) => ({
      name: cleanText(item?.name || "Producto", 140),
      code: cleanText(item?.code, 40),
      quantity: Math.max(0, Math.min(9999, Math.trunc(Number(item?.quantity) || 0))),
      lineTotal: safeAmount(item?.lineTotal),
      isGift: item?.isGift === true,
    })).filter((item) => item.quantity > 0);

    const itemsHtml = items.length
      ? items.map((item) => `
          <tr>
            <td style="padding:12px 10px;border-bottom:1px solid #edf1f5;vertical-align:top">
              <div style="font-weight:700;color:#17263a">${escapeHtml(item.name)}</div>
              ${item.code ? `<div style="font-size:11px;color:#78879a;margin-top:3px">Código: ${escapeHtml(item.code)}</div>` : ""}
              ${item.isGift ? `<div style="display:inline-block;margin-top:5px;padding:2px 7px;border-radius:20px;background:#e9f8ef;color:#247849;font-size:10px;font-weight:700;letter-spacing:.4px">REGALÍA</div>` : ""}
            </td>
            <td style="padding:12px 8px;border-bottom:1px solid #edf1f5;text-align:center;color:#526276;white-space:nowrap">${item.quantity}</td>
            <td style="padding:12px 10px;border-bottom:1px solid #edf1f5;text-align:right;font-weight:700;color:#17263a;white-space:nowrap">${crc(item.lineTotal)}</td>
          </tr>`).join("")
      : `<tr><td colspan="3" style="padding:12px;color:#78879a">Consultá el detalle completo en el comprobante PDF adjunto.</td></tr>`;

    const discountRow = discountTotal > 0
      ? `<tr><td style="padding:7px 0;color:#607086">Descuentos</td><td style="padding:7px 0;text-align:right;color:#24804f;font-weight:700">− ${crc(discountTotal)}</td></tr>`
      : "";
    const shippingRow = shippingIncluded
      ? `<tr><td style="padding:7px 0;color:#607086">Envío</td><td style="padding:7px 0;text-align:right;color:#17263a;font-weight:600">${shippingCost > 0 ? crc(shippingCost) : "Gratis"}</td></tr>`
      : "";

    const safeReceipt = escapeHtml(receiptNumber);
    const safeName = escapeHtml(customerName || "Cliente");
    const html = `
      <div style="margin:0;padding:30px 12px;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#19283b">
        <div style="max-width:620px;margin:0 auto">
          <div style="overflow:hidden;border-radius:16px 16px 0 0;background:#071321;padding:25px 30px 22px">
            <div style="font-size:23px;line-height:1;font-weight:800;letter-spacing:3px;color:#ffffff">BYTECH</div>
            <div style="margin-top:7px;font-size:11px;letter-spacing:1.5px;color:#a8bbd1">COSTA RICA · TECNOLOGÍA Y AUDIO</div>
            <div style="margin-top:21px;display:inline-block;padding:6px 10px;border:1px solid #25445f;border-radius:30px;color:#9edff0;font-size:10px;font-weight:700;letter-spacing:.8px">COMPRA REGISTRADA</div>
          </div>
          <div style="padding:29px 30px 26px;background:#ffffff;border:1px solid #e5ebf2;border-top:0">
            <p style="margin:0 0 12px;font-size:17px;font-weight:700;color:#15253a">Hola, ${safeName}.</p>
            <p style="margin:0 0 22px;font-size:14px;line-height:1.7;color:#53647a">Gracias por comprar en Bytech. Tu compra quedó registrada correctamente. Adjuntamos el comprobante en PDF para que podás guardarlo y consultarlo cuando lo necesités.</p>
            <div style="margin-bottom:23px;padding:15px 17px;border:1px solid #e6edf4;border-radius:11px;background:#f8fafc">
              <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:#8090a3">COMPROBANTE</div>
              <div style="margin-top:5px;font-size:19px;font-weight:800;color:#14263c">${safeReceipt}</div>
              ${dateLabel ? `<div style="margin-top:5px;font-size:12px;color:#78879a">${escapeHtml(dateLabel)}</div>` : ""}
            </div>
            <div style="font-size:11px;font-weight:800;letter-spacing:.8px;color:#718197;margin-bottom:9px">RESUMEN DE COMPRA</div>
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px">
              <thead><tr>
                <th style="padding:9px 10px;background:#f2f5f9;text-align:left;color:#65758a;font-size:10px;letter-spacing:.5px">PRODUCTO</th>
                <th style="padding:9px 8px;background:#f2f5f9;text-align:center;color:#65758a;font-size:10px;letter-spacing:.5px">CANT.</th>
                <th style="padding:9px 10px;background:#f2f5f9;text-align:right;color:#65758a;font-size:10px;letter-spacing:.5px">TOTAL</th>
              </tr></thead>
              <tbody>${itemsHtml}</tbody>
            </table>
            <div style="max-width:310px;margin:17px 0 0 auto">
              <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:12px;border-collapse:collapse">
                <tr><td style="padding:7px 0;color:#607086">Subtotal</td><td style="padding:7px 0;text-align:right;color:#17263a;font-weight:600">${crc(subtotal)}</td></tr>
                ${discountRow}
                ${shippingRow}
                <tr><td colspan="2" style="padding-top:11px;border-top:1px solid #e6edf4"></td></tr>
                <tr><td style="padding:3px 0;font-size:13px;font-weight:800;color:#17263a">TOTAL PAGADO</td><td style="padding:3px 0;text-align:right;font-size:19px;font-weight:800;color:#16804a;white-space:nowrap">${crc(total)}</td></tr>
              </table>
            </div>
            <div style="margin-top:19px;padding:11px 13px;background:#f8fafc;border-radius:8px;font-size:12px;color:#66778c">Método de pago: <strong style="color:#24364c">${escapeHtml(paymentMethod)}</strong></div>
            <div style="margin-top:25px;padding-top:19px;border-top:1px solid #edf1f5;font-size:13px;line-height:1.7;color:#53647a">Conservá este correo y el PDF adjunto como respaldo de tu compra.<br><strong style="color:#1c2d43">Gracias por elegir Bytech.</strong></div>
          </div>
          <div style="padding:17px 22px;text-align:center;font-size:10px;line-height:1.6;color:#8391a3">Bytech Costa Rica · Este comprobante comercial no sustituye una factura electrónica tributaria.</div>
        </div>
      </div>`;

    const plainLines = [
      `Hola, ${customerName}.`,
      "Gracias por comprar en Bytech. Tu compra quedó registrada correctamente.",
      `Comprobante: ${receiptNumber}`,
      dateLabel ? `Fecha: ${dateLabel}` : "",
      "Detalle:",
      ...items.map((item) => `- ${item.name}${item.code ? ` (${item.code})` : ""} x${item.quantity}: ${crc(item.lineTotal)}${item.isGift ? " - REGALÍA" : ""}`),
      `Subtotal: ${crc(subtotal)}`,
      discountTotal > 0 ? `Descuentos: -${crc(discountTotal)}` : "",
      shippingIncluded ? `Envío: ${shippingCost > 0 ? crc(shippingCost) : "Gratis"}` : "",
      `TOTAL PAGADO: ${crc(total)}`,
      `Método de pago: ${paymentMethod}`,
      "Adjuntamos el comprobante comercial en PDF.",
      "Bytech Costa Rica",
    ].filter(Boolean).join("\n");

    const emailPayload = {
      from: fromEmail,
      to: [recipient],
      subject: `Tu comprobante de compra ${receiptNumber} | Bytech Costa Rica`,
      html,
      text: plainLines,
      attachments: [{ filename, content: pdfBase64 }],
    };

    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(emailPayload),
    });
    const resendData = await resendResponse.json().catch(() => ({}));
    if (!resendResponse.ok) {
      console.error("Resend rechazó el correo", { status: resendResponse.status, message: resendData?.message });
      const message = typeof resendData?.message === "string" ? resendData.message : "El proveedor de correo rechazó el envío.";
      return jsonResponse({ error: message }, 502);
    }

    return jsonResponse({ id: resendData?.id ?? null, message: "Comprobante enviado correctamente." });
  } catch (error) {
    console.error("send-receipt error", error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Error interno al enviar el comprobante." }, 500);
  }
});
