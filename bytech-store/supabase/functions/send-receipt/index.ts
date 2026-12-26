import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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
    if (userError || !userData.user) return jsonResponse({ error: "La sesión no es válida." }, 401);

    const { data: adminRecord, error: adminError } = await supabase
      .from("admin_users")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (adminError || !adminRecord) return jsonResponse({ error: "No tenés permisos para enviar recibos." }, 403);

    const body = await request.json();
    const recipient = String(body?.recipient ?? "").trim();
    const customerName = String(body?.customerName ?? "Cliente").trim().slice(0, 160);
    const receiptNumber = String(body?.receiptNumber ?? "").trim().slice(0, 40);
    const filename = String(body?.filename ?? "Bytech-recibo.pdf").replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 100);
    const pdfBase64 = String(body?.pdfBase64 ?? "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return jsonResponse({ error: "El correo del cliente no es válido." }, 400);
    if (!receiptNumber || !pdfBase64) return jsonResponse({ error: "Faltan los datos del recibo PDF." }, 400);
    if (pdfBase64.length > 7_000_000) return jsonResponse({ error: "El PDF supera el tamaño máximo permitido." }, 413);

    const emailPayload = {
      from: fromEmail,
      to: [recipient],
      subject: `Tu comprobante de compra ${receiptNumber} | Bytech Costa Rica`,
      html: `
        <div style="font-family:Arial,sans-serif;color:#182536;line-height:1.6;max-width:600px;margin:auto">
          <div style="background:#08111f;padding:22px 26px;color:#fff;border-radius:12px 12px 0 0">
            <strong style="font-size:22px;letter-spacing:2px">BYTECH</strong><br>
            <span style="color:#b8c9d9;font-size:12px">Costa Rica · Tecnología y audio</span>
          </div>
          <div style="padding:24px;border:1px solid #e2e8ef;border-top:0;border-radius:0 0 12px 12px">
            <p>Hola ${customerName.replace(/[&<>"']/g, "").slice(0, 100)},</p>
            <p>Gracias por tu compra. Adjuntamos el comprobante comercial <strong>${receiptNumber.replace(/[&<>"']/g, "")}</strong> de Bytech en formato PDF.</p>
            <p>Conservá este documento como respaldo de tu operación. Este comprobante interno no sustituye una factura electrónica tributaria emitida por el sistema correspondiente.</p>
            <p style="margin-top:26px">Saludos,<br><strong>Bytech Costa Rica</strong></p>
          </div>
        </div>`,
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
      const message = typeof resendData?.message === "string" ? resendData.message : "El proveedor de correo rechazó el envío.";
      return jsonResponse({ error: message }, 502);
    }

    return jsonResponse({ id: resendData?.id ?? null, message: "Recibo enviado correctamente." });
  } catch (error) {
    console.error("send-receipt error", error);
    return jsonResponse({ error: error instanceof Error ? error.message : "Error interno al enviar el recibo." }, 500);
  }
});
