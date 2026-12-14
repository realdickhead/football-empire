var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/worker.js
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
}), "json");
var now = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toISOString(), "now");
var rand = /* @__PURE__ */ __name((n = 18) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join(""), "rand");
async function sessionOK(req, env) {
  const token = (req.headers.get("Cookie") || "").split(";").map((x) => x.trim()).find((x) => x.startsWith("fe_session="))?.slice(11);
  if (!token) return false;
  const row = await env.DB.prepare("SELECT token FROM sessions WHERE token=? AND expires_at>?").bind(token, Date.now()).first();
  return !!row;
}
__name(sessionOK, "sessionOK");
async function admin(req, env) {
  return await sessionOK(req, env);
}
__name(admin, "admin");
async function bodyJSON(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}
__name(bodyJSON, "bodyJSON");
async function setting(env, key) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return r?.value || "";
}
__name(setting, "setting");
async function route(req, env) {
  const url = new URL(req.url), p = url.pathname, method = req.method;
  if (p === "/api/public" && method === "GET") {
    const packages = await env.DB.prepare(
      "SELECT id,name,price,description FROM packages ORDER BY price"
    ).all();

    const results = await env.DB.prepare(
      `SELECT id,tier,ticket_title,ticket_date,screenshot_url,overall_result,published_at
     FROM verified_results
     WHERE status='published'
     ORDER BY published_at DESC`
    ).all();
    const verifiedResults = [];
    for (const result of results.results) {
      const matches = await env.DB.prepare(
        `SELECT match_name,competition,match_date,selection,final_score,outcome
       FROM verified_result_matches
       WHERE result_id=?
       ORDER BY rowid ASC`
      ).bind(result.id).all();
      verifiedResults.push({
        ...result,
        matches: matches.results
      });
    }
    return json({
      packages: packages.results,
      verifiedResults,
      whatsappSupport: await setting(env, "whatsapp_support_link")
    });
  }
  if (p === "/api/payment-details" && method === "POST") {
    const { packageId } = await bodyJSON(req);
    if (!["regular", "vip", "vvip"].includes(packageId))
      return json({ error: "Choose a valid package." }, 400);
    const pkg = await env.DB.prepare(
      "SELECT id,price FROM packages WHERE id=?"
    ).bind(packageId).first();
    if (!pkg)
      return json({ error: "Choose a valid package." }, 400);
    return json({
      phone: await setting(env, "mpesa_phone"),
      amount: pkg.price,
      packageId: pkg.id
    });
  }
  if (p === "/api/orders" && method === "POST") {
    const form = await bodyJSON(req);
    const name = String(form.name || "").trim();
    const phone = String(form.phone || "").trim();
    const packageId = String(form.packageId || "");
    const code = String(form.transactionCode || "").trim();
    if (!name || name.length > 80 || !phone || phone.length > 20)
      return json({ error: "Enter your name and phone number." }, 400);
    if (!/^(?:0[17]\d{8}|254[17]\d{8}|\+254[17]\d{8})$/.test(phone))
      return json({ error: "Enter a valid Kenyan mobile number, e.g. 0712345678 or 254712345678." }, 400);
    if (!["regular", "vip", "vvip"].includes(packageId))
      return json({ error: "Choose a valid package." }, 400);
    if (!code)
      return json({ error: "Enter your M-Pesa transaction code." }, 400);
    if (code.length > 30)
      return json({ error: "M-Pesa transaction code must be 30 characters or fewer." }, 400);
    const pkg = await env.DB.prepare(
      "SELECT id,price FROM packages WHERE id=?"
    ).bind(packageId).first();
    if (!pkg)
      return json({ error: "Choose a valid package." }, 400);
    const duplicate = await env.DB.prepare(
      "SELECT id FROM orders WHERE transaction_code=?"
    ).bind(code).first();
    if (duplicate)
      return json({ error: "This M-Pesa transaction code has already been submitted." }, 400);
    const id = "FE-" + rand(5).toUpperCase();
    const stamp = now();
    try {
      await env.DB.prepare(
        "INSERT INTO orders(id,customer_name,phone,package_id,amount,transaction_code,proof_key,status,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,'pending',?,?)"
      ).bind(id, name, phone, packageId, pkg.price, code, stamp, stamp).run();
    } catch (e) {
      if (String(e.message || e).toLowerCase().includes("unique"))
        return json({ error: "This M-Pesa transaction code has already been submitted." }, 400);
      throw e;
    }
    return json({
      id,
      status: "pending",
      packageId,
      ticketId: null,
      amount: pkg.price,
      customerName: name,
      phone,
      transactionCode: code
    });
  }
  if (p.startsWith("/api/tickets/") && method === "GET") {
    const ticketId = decodeURIComponent(p.split("/").pop());
    const row = await env.DB.prepare(
      "SELECT ticket_id,package_id,status,used_at FROM orders WHERE ticket_id=?"
    ).bind(ticketId).first();
    if (!row)
      return json({ error: "Football Empire ticket not found." }, 404);
    const names = { regular: "Regular", vip: "VIP", vvip: "VVIP" };
    let ticketStatus = row.status;
    if (row.status === "approved") {
      ticketStatus = row.used_at ? "used" : "available";
    }
    return json({
      valid: row.status === "approved" && !row.used_at,
      ticketId: row.ticket_id,
      packageId: row.package_id,
      packageName: names[row.package_id] || row.package_id,
      status: ticketStatus,
      usedAt: row.used_at || null
    });
  }
  if (p.startsWith("/api/tickets/") && p.endsWith("/use") && method === "POST") {
    if (!await admin(req, env))
      return json({ error: "Admin login required to confirm ticket entry." }, 401);
    const ticketId = decodeURIComponent(p.split("/")[3] || "");
    if (!ticketId)
      return json({ error: "Enter a valid ticket code." }, 400);
    const row = await env.DB.prepare(
      "SELECT ticket_id,status,used_at FROM orders WHERE ticket_id=?"
    ).bind(ticketId).first();
    if (!row)
      return json({ error: "Football Empire ticket not found." }, 404);
    if (row.status !== "approved")
      return json({ error: "This ticket is not valid for entry." }, 400);
    if (row.used_at)
      return json({ error: "This ticket has already been used." }, 409);
    const stamp = now();
    const result = await env.DB.prepare(
      "UPDATE orders SET used_at=?,updated_at=? WHERE ticket_id=? AND status='approved' AND used_at IS NULL"
    ).bind(stamp, stamp, ticketId).run();
    if (!result.meta.changes)
      return json({ error: "This ticket has already been used or is no longer valid." }, 409);
    return json({
      ok: true,
      status: "used",
      ticketId,
      usedAt: stamp
    });
  }
  if (p === "/api/orders/lookup" && method === "POST") {
    const form = await bodyJSON(req);
    const id = String(form.id || "").trim();
    const phone = String(form.phone || "").trim();
    if (!id || !phone)
      return json({ error: "Enter your order reference and purchase phone number." }, 400);
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(ip)
        )
      )
    ).map((b) => b.toString(16).padStart(2, "0")).join("");
    const nowSeconds = Math.floor(Date.now() / 1e3);
    const cutoff = nowSeconds - 900;
    await env.DB.prepare(`
    INSERT INTO lookup_rate_limits(ip_hash,window_start,attempts)
    VALUES(?,?,1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      window_start=CASE
        WHEN lookup_rate_limits.window_start<=? THEN excluded.window_start
        ELSE lookup_rate_limits.window_start
      END,
      attempts=CASE
        WHEN lookup_rate_limits.window_start<=? THEN 1
        ELSE lookup_rate_limits.attempts+1
      END
  `).bind(ipHash, nowSeconds, cutoff, cutoff).run();
    const attempts = await env.DB.prepare(
      "SELECT attempts FROM lookup_rate_limits WHERE ip_hash=?"
    ).bind(ipHash).first();
    if (attempts && attempts.attempts > 5)
      return json({ error: "Too many lookup attempts. Please try again after 15 minutes." }, 429);
    const o = await env.DB.prepare(
      "SELECT id,customer_name,phone,package_id,amount,status,ticket_id,used_at,created_at FROM orders WHERE id=?"
    ).bind(id).first();
    if (!o || String(o.phone || "").trim() !== phone)
      return json({ error: "Order not found or phone number does not match." }, 404);
    delete o.phone;
    if (o.status === "approved") {
      const access = await env.DB.prepare(
        "SELECT t.id,t.ticket_code,t.title,t.selections_text,t.screenshot_url,t.package_id FROM ticket_access a JOIN published_tickets t ON t.id=a.published_ticket_id WHERE a.order_id=?"
      ).bind(id).first();
      if (access && access.package_id === o.package_id) {
        o.purchasedTicket = {
          ticketCode: access.ticket_code,
          ticketId: o.ticket_id,
          title: access.title,
          selections: access.selections_text,
          screenshotUrl: access.screenshot_url,
          status: o.status === "revoked" ? "revoked" : o.used_at ? "used" : "available",
          usedAt: o.used_at || null
        };
      } else {
        o.purchasedTicket = null;
      }
      if (o.status === "approved")
        o.groupLink = await setting(env, "whatsapp_group_link");
    }
    return json(o);
  }
  if (p === "/api/admin/login" && method === "POST") {
    const { password } = await bodyJSON(req);
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    const hashBuffer = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(ip)
    );
    const ipHash = Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const nowSeconds = Math.floor(Date.now() / 1e3);
    const cutoff = nowSeconds - 900;
    const limit = await env.DB.prepare(
      "SELECT window_start,attempts FROM admin_login_limits WHERE ip_hash=?"
    ).bind(ipHash).first();
    if (limit && limit.window_start > cutoff && limit.attempts >= 5) {
      return json({
        error: "Too many failed login attempts. Please wait for the 15-minute attempt window to reset."
      }, 429);
    }
    if (!env.ADMIN_PASSWORD || password !== env.ADMIN_PASSWORD) {
      await env.DB.prepare(`
        INSERT INTO admin_login_limits(ip_hash,window_start,attempts)
        VALUES(?,?,1)
        ON CONFLICT(ip_hash) DO UPDATE SET
          window_start=CASE
            WHEN admin_login_limits.window_start<=? THEN excluded.window_start
            ELSE admin_login_limits.window_start
          END,
          attempts=CASE
            WHEN admin_login_limits.window_start<=? THEN 1
            ELSE admin_login_limits.attempts+1
          END
      `).bind(ipHash, nowSeconds, cutoff, cutoff).run();
      return json({ error: "Incorrect password." }, 401);
    }
    await env.DB.prepare(
      "DELETE FROM admin_login_limits WHERE ip_hash=?"
    ).bind(ipHash).run();
    const token = rand(24), expiry = Date.now() + 7 * 24 * 60 * 60 * 1e3;
    await env.DB.prepare(
      "INSERT INTO sessions(token,expires_at) VALUES(?,?)"
    ).bind(token, expiry).run();
    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        "content-type": "application/json",
        "set-cookie": `fe_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`
      }
    });
  }
  if (p === "/api/admin/logout" && method === "POST") {
    const token = (req.headers.get("Cookie") || "").split(";").map((x) => x.trim()).find((x) => x.startsWith("fe_session="))?.slice(11);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token=?").bind(token).run();
    return new Response("{}", { headers: { "content-type": "application/json", "set-cookie": "fe_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0" } });
  }
  if (p.startsWith("/api/admin/")) {
    if (!await admin(req, env)) return json({ error: "Please log in." }, 401);
    if (p === "/api/admin/test-orders" && method === "POST") {
      const b = await bodyJSON(req);
      const name = String(b.customerName || "").trim();
      const phone = String(b.phone || "").trim();
      const packageId = String(b.packageId || "");
      if (!name || name.length > 80)
        return json({ error: "Enter a test customer name (maximum 80 characters)." }, 400);
      if (!/^(?:0[17]\\d{8}|254[17]\\d{8}|\\+254[17]\\d{8})$/.test(phone))
        return json({ error: "Enter a valid Kenyan mobile number." }, 400);
      if (!["regular", "vip", "vvip"].includes(packageId))
        return json({ error: "Choose a valid package." }, 400);
      const pkg = await env.DB.prepare(
        "SELECT id,price FROM packages WHERE id=?"
      ).bind(packageId).first();
      if (!pkg) return json({ error: "Package not found." }, 404);
      const id = "FE-TEST-" + rand(6).toUpperCase();
      const stamp = now();
      await env.DB.prepare(
        "INSERT INTO orders(id,customer_name,phone,package_id,amount,transaction_code,proof_key,status,ticket_id,created_at,updated_at,is_test) VALUES(?,?,?,?,?,NULL,NULL,'pending',NULL,?,?,1)"
      ).bind(id, name, phone, packageId, pkg.price, stamp, stamp).run();
      return json({ id, status: "pending", is_test: 1, packageId, amount: pkg.price });
    }
    if (p === "/api/admin/orders" && method === "GET") {
      const r = await env.DB.prepare(
        "SELECT id,customer_name,phone,package_id,amount,transaction_code,status,ticket_id,created_at,is_test FROM orders ORDER BY created_at DESC LIMIT 200"
      ).all();
      return json(r.results);
    }
    if (p === "/api/admin/packages" && method === "GET") {
      const r = await env.DB.prepare("SELECT id,name,price,description FROM packages ORDER BY price").all();
      return json(r.results);
    }
    if (p === "/api/admin/packages" && method === "POST") {
      const b = await bodyJSON(req);
      for (const id of ["regular", "vip", "vvip"]) {
        const price = Number(b[id]);
        if (!Number.isInteger(price) || price < 1 || price > 1e6) return json({ error: "Enter valid prices for all three packages." }, 400);
        await env.DB.prepare("UPDATE packages SET price=? WHERE id=?").bind(price, id).run();
      }
      return json({ ok: true });
    }
    if (p.startsWith("/api/admin/orders/") && method === "POST") {
      if (!await admin(req, env))
        return json({ error: "Admin login required." }, 401);
      const id = decodeURIComponent(p.split("/").pop());
      const { decision } = await bodyJSON(req);
      if (!["approve", "reject", "revoke"].includes(decision))
        return json({ error: "Invalid decision." }, 400);
      const o = await env.DB.prepare(
        "SELECT id,package_id,status FROM orders WHERE id=?"
      ).bind(id).first();
      if (!o) return json({ error: "Order not found." }, 404);
      if (decision === "approve") {
        if (o.status !== "pending")
          return json({ error: "Only pending orders can be approved." }, 400);
        const selected = await env.DB.prepare(
          "SELECT id,package_id,status FROM published_tickets WHERE package_id=? AND status='published' ORDER BY published_at DESC,created_at DESC LIMIT 1"
        ).bind(o.package_id).first();
        if (!selected)
          return json({ error: "No published ticket offer is available for this package." }, 400);
        const ticket = "FEM-" + rand(6).toUpperCase();
        const stamp = now();
        const results = await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO ticket_access(order_id,published_ticket_id,granted_at) SELECT ?,id,? FROM published_tickets WHERE id=? AND package_id=? AND status='published' AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='pending')"
          ).bind(id, stamp, selected.id, o.package_id, id),
          env.DB.prepare(
            "UPDATE orders SET status='approved',ticket_id=?,updated_at=? WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM ticket_access WHERE order_id=? AND published_ticket_id=?)"
          ).bind(ticket, stamp, id, id, selected.id)
        ]);
        if (!results[0].meta.changes)
          return json({ error: "Ticket assignment failed. Refresh and try again." }, 409);
        if (!results[1].meta.changes)
          return json({ error: "Order approval failed. Please refresh and check the order." }, 409);
        return json({ ok: true, ticket });
      }
      if (decision === "revoke") {
        if (o.status !== "approved")
          return json({ error: "Only approved orders can be revoked." }, 400);
        await env.DB.prepare(
          "UPDATE orders SET status='revoked',updated_at=? WHERE id=? AND status='approved'"
        ).bind(now(), id).run();
        return json({ ok: true, ticket: null });
      } else {
        if (o.status !== "pending")
          return json({ error: "Only pending orders can be rejected." }, 400);
        await env.DB.prepare(
          "UPDATE orders SET status='rejected',ticket_id=NULL,updated_at=? WHERE id=? AND status='pending'"
        ).bind(now(), id).run();
      }
      return json({ ok: true, ticket: null });
    }
    if (p === "/api/admin/tips" && method === "GET") {
      const r = await env.DB.prepare("SELECT * FROM tips ORDER BY id DESC LIMIT 100").all();
      return json(r.results);
    }
    if (p === "/api/admin/tips" && method === "POST") {
      const { title, body, tier } = await bodyJSON(req);
      if (!title || !body || !["regular", "vip", "vvip"].includes(tier)) return json({ error: "Complete all tip fields." }, 400);
      await env.DB.prepare("INSERT INTO tips(title,body,tier,created_at) VALUES(?,?,?,?)").bind(title, body, tier, now()).run();
      return json({ ok: true });
    }
    if (p.startsWith("/api/admin/tips/") && method === "DELETE") {
      await env.DB.prepare("DELETE FROM tips WHERE id=?").bind(Number(p.split("/").pop())).run();
      return json({ ok: true });
    }
    if (p === "/api/admin/tickets" && method === "GET") {
      const r = await env.DB.prepare(
        "SELECT p.id,p.ticket_code,p.package_id,p.title,p.selections_text,p.screenshot_url,p.status,p.created_at,p.published_at,CASE WHEN ta.published_ticket_id IS NULL THEN 0 ELSE 1 END AS assigned FROM published_tickets p LEFT JOIN ticket_access ta ON ta.published_ticket_id=p.id ORDER BY p.created_at DESC LIMIT 200"
      ).all();
      return json(r.results);
    }
    if (p === "/api/admin/tickets" && method === "POST") {
      const b = await bodyJSON(req);
      const packageId = String(b.packageId || "");
      const title = String(b.title || "").trim();
      const selectionsText = String(b.selectionsText || "").trim();
      const screenshotUrl = String(b.screenshotUrl || "").trim();
      if (!["regular", "vip", "vvip"].includes(packageId))
        return json({ error: "Choose a valid membership tier." }, 400);
      if (!title || title.length > 120 || !selectionsText || selectionsText.length > 12e3)
        return json({ error: "Enter a title and ticket selections. Check the text length." }, 400);
      if (screenshotUrl && (!screenshotUrl.startsWith("https://") || screenshotUrl.length > 1e3))
        return json({ error: "Screenshot link must be a valid HTTPS link." }, 400);
      const id = "FT-" + rand(6).toUpperCase();
      const ticketCode = "FET-" + rand(6).toUpperCase();
      const stamp = now();
      await env.DB.prepare(
        "INSERT INTO published_tickets(id,ticket_code,package_id,title,selections_text,screenshot_url,status,created_at,published_at) VALUES(?,?,?,?,?,?,'draft',?,NULL)"
      ).bind(id, ticketCode, packageId, title, selectionsText, screenshotUrl || null, stamp).run();
      return json({ ok: true, id, ticketCode, status: "draft" });
    }
    if (p.startsWith("/api/admin/tickets/") && method === "POST") {
      const id = decodeURIComponent(p.split("/").pop());
      const b = await bodyJSON(req);
      if (b.action === "update") {
        const packageId = String(b.packageId || "");
        const title = String(b.title || "").trim();
        const selectionsText = String(b.selectionsText || "").trim();
        const screenshotUrl = String(b.screenshotUrl || "").trim();

        if (!["regular", "vip", "vvip"].includes(packageId))
          return json({ error: "Choose a valid membership tier." }, 400);

        if (!title || title.length > 120 || !selectionsText || selectionsText.length > 12000)
          return json({ error: "Enter a valid title and ticket selections." }, 400);

        if (screenshotUrl && (!screenshotUrl.startsWith("https://") || screenshotUrl.length > 1000))
          return json({ error: "Screenshot link must be a valid HTTPS link." }, 400);

        const result = await env.DB.prepare(
          "UPDATE published_tickets SET package_id=?,title=?,selections_text=?,screenshot_url=? WHERE id=? AND status='draft' AND NOT EXISTS (SELECT 1 FROM ticket_access WHERE published_ticket_id=?)"
        ).bind(packageId, title, selectionsText, screenshotUrl || null, id, id).run();

        if (!result.meta || result.meta.changes !== 1)
          return json({ error: "Ticket not found, no longer a draft, or already assigned to a customer. Editing is blocked." }, 403);

        return json({ ok: true, id, status: "draft" });
      }
      const status = String(b.status || "");
      if (!["published", "draft", "archived"].includes(status))
        return json({ error: "Choose published, draft or archived." }, 400);
      const ticket = await env.DB.prepare(
        "SELECT id FROM published_tickets WHERE id=?"
      ).bind(id).first();
      if (!ticket) return json({ error: "Ticket not found." }, 404);
      await env.DB.prepare(
        "UPDATE published_tickets SET status=?,published_at=CASE WHEN ?='published' THEN COALESCE(published_at,?) ELSE published_at END WHERE id=?"
      ).bind(status, status, now(), id).run();
      return json({ ok: true, id, status });
    }
    if (p === "/api/admin/verified-results" && method === "GET") {
      const results = await env.DB.prepare(
        "SELECT id,tier,ticket_title,ticket_date,screenshot_url,overall_result,status,created_at,published_at FROM verified_results ORDER BY created_at DESC LIMIT 200"
      ).all();
      const output = [];
      for (const result of results.results) {
        const matches = await env.DB.prepare(
          "SELECT match_name,competition,match_date,selection,final_score,outcome FROM verified_result_matches WHERE result_id=? ORDER BY rowid ASC"
        ).bind(result.id).all();
        output.push({ ...result, matches: matches.results });
      }
      return json(output);
    }
    if (p === "/api/admin/verified-results" && method === "POST") {
      const b = await bodyJSON(req);
      const tier = String(b.tier || "").toLowerCase();
      const title = String(b.ticketTitle || "").trim();
      const ticketDate = String(b.ticketDate || "").trim();
      const screenshotUrl = String(b.screenshotUrl || "").trim();
      const matches = Array.isArray(b.matches) ? b.matches : [];
      if (!["regular", "vip", "vvip"].includes(tier))
        return json({ error: "Choose a valid tier." }, 400);
      if (!title || title.length > 120)
        return json({ error: "Enter a valid ticket title." }, 400);
      if (!matches.length || matches.length > 100)
        return json({ error: "Add between 1 and 100 matches." }, 400);
      if (screenshotUrl && (!screenshotUrl.startsWith("https://") || screenshotUrl.length > 1e3))
        return json({ error: "Screenshot link must be HTTPS." }, 400);
      for (const m of matches) {
        if (!String(m.matchName || "").trim() || !String(m.selection || "").trim() || !String(m.finalScore || "").trim() || !String(m.outcome || "").trim()) {
          return json({ error: "Complete the match name, selection, final score and outcome for every match." }, 400);
        }
      }
      if (matches.some((m) => String(m.outcome).trim().toUpperCase() !== "WIN"))
        return json({ error: "Only tickets with every match confirmed as WIN can be published in Verified Winning Results." }, 400);
      const id = "VR-" + rand(6).toUpperCase();
      const stamp = now();
      await env.DB.prepare(
        "INSERT INTO verified_results(id,tier,ticket_title,ticket_date,screenshot_url,overall_result,status,created_at,published_at) VALUES(?,?,?,?,?,'WIN','draft',?,NULL)"
      ).bind(id, tier, title, ticketDate || null, screenshotUrl || null, stamp).run();
      for (const m of matches) {
        await env.DB.prepare(
          "INSERT INTO verified_result_matches(result_id,match_name,competition,match_date,selection,final_score,outcome) VALUES(?,?,?,?,?,?,?)"
        ).bind(
          id,
          String(m.matchName).trim(),
          String(m.competition || "").trim(),
          String(m.matchDate || "").trim(),
          String(m.selection).trim(),
          String(m.finalScore).trim(),
          String(m.outcome).trim()
        ).run();
      }
      return json({ ok: true, id, status: "draft" });
    }
    if (p.startsWith("/api/admin/verified-results/") && method === "POST") {
      const id = decodeURIComponent(p.split("/").pop());
      const b = await bodyJSON(req);
      const status = String(b.status || "");
      if (!["published", "draft"].includes(status))
        return json({ error: "Choose published or draft." }, 400);
      const result = await env.DB.prepare(
        "SELECT id FROM verified_results WHERE id=?"
      ).bind(id).first();
      if (!result)
        return json({ error: "Verified result not found." }, 404);
      await env.DB.prepare(
        "UPDATE verified_results SET status=?,published_at=CASE WHEN ?='published' THEN COALESCE(published_at,?) ELSE published_at END WHERE id=?"
      ).bind(status, status, now(), id).run();
      return json({ ok: true, id, status });
    }
    if (p === "/api/admin/settings" && method === "GET") {
      return json({ mpesaPhone: await setting(env, "mpesa_phone"), groupLink: await setting(env, "whatsapp_group_link"), supportLink: await setting(env, "whatsapp_support_link") });
    }
    if (p === "/api/admin/settings" && method === "POST") {
      const b = await bodyJSON(req);
      for (const [k, v] of [["mpesa_phone", b.mpesaPhone], ["whatsapp_group_link", b.groupLink], ["whatsapp_support_link", b.supportLink]]) {
        if (typeof v === "string") {
          await env.DB.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k, v.trim()).run();
        }
      }
      return json({ ok: true });
    }
  }
  return env.ASSETS.fetch(req);
}
__name(route, "route");
var worker_default = { fetch: route };
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map

