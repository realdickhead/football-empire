const json = (data, status=200) => new Response(JSON.stringify(data), {
  status, headers: {"content-type":"application/json; charset=utf-8","cache-control":"no-store"}
});
const now = () => new Date().toISOString();
const rand = (n=18) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2,"0")).join("");
async function sessionOK(req, env) {
  const token = (req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("fe_session="))?.slice(11);
  if (!token) return false;
  const row = await env.DB.prepare("SELECT token FROM sessions WHERE token=? AND expires_at>?").bind(token,Date.now()).first();
  return !!row;
}
async function admin(req, env) { return await sessionOK(req,env); }
async function bodyJSON(req) { try { return await req.json(); } catch { return {}; } }
async function setting(env,key) {
  const r=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return r?.value || "";
}
async function route(req, env) {
  const url=new URL(req.url), p=url.pathname, method=req.method;
  if (p==="/api/public" && method==="GET") {
    const packages=await env.DB.prepare("SELECT id,name,price,description FROM packages ORDER BY price").all();
    const tips=await env.DB.prepare("SELECT id,title,body,tier,created_at FROM tips WHERE tier='regular' ORDER BY id DESC LIMIT 20").all();
    return json({packages:packages.results,tips:tips.results,whatsappSupport:await setting(env,"whatsapp_support_link")});
  }
  if (p==="/api/payment-details" && method==="POST") {
    const {packageId}=await bodyJSON(req);
    const pkg=await env.DB.prepare("SELECT id,price FROM packages WHERE id=?").bind(packageId).first();
    if(!pkg) return json({error:"Choose a valid package."},400);
    return json({phone:await setting(env,"mpesa_phone"),amount:pkg.price});
  }
  if (p==="/api/orders" && method==="POST") {
    const form=await req.formData();
    const name=String(form.get("name")||"").trim(), phone=String(form.get("phone")||"").trim();
    const packageId=String(form.get("packageId")||""), code=String(form.get("transactionCode")||"").trim();
    const proof=form.get("proof");
    const pkg=await env.DB.prepare("SELECT id,price FROM packages WHERE id=?").bind(packageId).first();
    if(!name||!phone||!pkg||(!code && !(proof instanceof File && proof.size))) return json({error:"Enter your details and provide a transaction code or screenshot."},400);
    if(proof instanceof File && proof.size) {
      if(proof.size>5*1024*1024 || !["image/jpeg","image/png","image/webp"].includes(proof.type)) return json({error:"Screenshot must be JPG, PNG or WEBP and under 5 MB."},400);
    }
    const id="FE-"+rand(5).toUpperCase(), stamp=now();
    let proofKey=null;
    if(proof instanceof File && proof.size) {
      proofKey=`proofs/${id}-${rand(3)}`;
      await env.PAYMENTS.put(proofKey,proof.stream(),{httpMetadata:{contentType:proof.type}});
    }
    await env.DB.prepare("INSERT INTO orders(id,customer_name,phone,package_id,amount,transaction_code,proof_key,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)")
      .bind(id,name,phone,packageId,pkg.price,code||null,proofKey,stamp,stamp).run();
    return json({id,status:"pending"});
  }
  if (p.startsWith("/api/orders/") && method==="GET") {
    const id=decodeURIComponent(p.split("/").pop());
    const o=await env.DB.prepare("SELECT id,package_id,amount,status,ticket_id,created_at FROM orders WHERE id=?").bind(id).first();
    if(!o) return json({error:"Order not found."},404);
    if(o.status==="approved") {
      o.groupLink=await setting(env,"whatsapp_group_link");
      const rank={regular:1,vip:2,vvip:3}[o.package_id]||1;
      const tips=await env.DB.prepare("SELECT id,title,body,tier,created_at FROM tips WHERE CASE tier WHEN 'regular' THEN 1 WHEN 'vip' THEN 2 WHEN 'vvip' THEN 3 ELSE 1 END<=? ORDER BY id DESC LIMIT 50").bind(rank).all();
      o.tips=tips.results;
    }
    return json(o);
  }
  if (p==="/api/admin/login" && method==="POST") {
    const {password}=await bodyJSON(req);
    if(!env.ADMIN_PASSWORD || password!==env.ADMIN_PASSWORD) return json({error:"Incorrect password."},401);
    const token=rand(24), expiry=Date.now()+7*24*60*60*1000;
    await env.DB.prepare("INSERT INTO sessions(token,expires_at) VALUES(?,?)").bind(token,expiry).run();
    return new Response(JSON.stringify({ok:true}),{headers:{"content-type":"application/json","set-cookie":`fe_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`}});
  }
  if (p==="/api/admin/logout" && method==="POST") {
    const token=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("fe_session="))?.slice(11);
    if(token) await env.DB.prepare("DELETE FROM sessions WHERE token=?").bind(token).run();
    return new Response("{}",{headers:{"content-type":"application/json","set-cookie":"fe_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"}});
  }
  if (p.startsWith("/api/admin/")) {
    if(!await admin(req,env)) return json({error:"Please log in."},401);
    if(p==="/api/admin/packages" && method==="GET") {
      const r=await env.DB.prepare("SELECT id,name,price,description FROM packages ORDER BY price").all(); return json(r.results);
    }
    if(p==="/api/admin/packages" && method==="POST") {
      const b=await bodyJSON(req);
      for(const id of ["regular","vip","vvip"]) {
        const price=Number(b[id]);
        if(!Number.isInteger(price)||price<1||price>1000000) return json({error:"Enter valid prices for all three packages."},400);
        await env.DB.prepare("UPDATE packages SET price=? WHERE id=?").bind(price,id).run();
      }
      return json({ok:true});
    }
    if(p==="/api/admin/orders" && method==="GET") {
      const rows=await env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 300").all();
      return json(rows.results.map(({proof_key,...o})=>({...o,hasProof:!!proof_key})));
    }
    if(p.startsWith("/api/admin/proof/") && method==="GET") {
      const id=decodeURIComponent(p.split("/").pop());
      const o=await env.DB.prepare("SELECT proof_key FROM orders WHERE id=?").bind(id).first();
      if(!o?.proof_key) return json({error:"No screenshot found."},404);
      const obj=await env.PAYMENTS.get(o.proof_key);
      if(!obj) return json({error:"Screenshot unavailable."},404);
      return new Response(obj.body,{headers:{"content-type":obj.httpMetadata?.contentType||"application/octet-stream","cache-control":"no-store"}});
    }
    if(p.startsWith("/api/admin/orders/") && method==="POST") {
      const id=decodeURIComponent(p.split("/").pop()), {decision}=await bodyJSON(req);
      if(!["approve","reject"].includes(decision)) return json({error:"Invalid decision."},400);
      const o=await env.DB.prepare("SELECT id FROM orders WHERE id=?").bind(id).first();
      if(!o) return json({error:"Order not found."},404);
      const ticket=decision==="approve"?"FEM-"+rand(6).toUpperCase():null;
      await env.DB.prepare("UPDATE orders SET status=?,ticket_id=?,updated_at=? WHERE id=?")
        .bind(decision==="approve"?"approved":"rejected",ticket,now(),id).run();
      return json({ok:true,ticket});
    }
    if(p==="/api/admin/tips" && method==="GET") {
      const r=await env.DB.prepare("SELECT * FROM tips ORDER BY id DESC LIMIT 100").all(); return json(r.results);
    }
    if(p==="/api/admin/tips" && method==="POST") {
      const {title,body,tier}=await bodyJSON(req);
      if(!title||!body||!["regular","vip","vvip"].includes(tier)) return json({error:"Complete all tip fields."},400);
      await env.DB.prepare("INSERT INTO tips(title,body,tier,created_at) VALUES(?,?,?,?)").bind(title,body,tier,now()).run();
      return json({ok:true});
    }
    if(p.startsWith("/api/admin/tips/") && method==="DELETE") {
      await env.DB.prepare("DELETE FROM tips WHERE id=?").bind(Number(p.split("/").pop())).run(); return json({ok:true});
    }
    if(p==="/api/admin/settings" && method==="GET") return json({mpesaPhone:await setting(env,"mpesa_phone"),groupLink:await setting(env,"whatsapp_group_link"),supportLink:await setting(env,"whatsapp_support_link")});
    if(p==="/api/admin/settings" && method==="POST") {
      const b=await bodyJSON(req);
      for(const [k,v] of [["mpesa_phone",b.mpesaPhone],["whatsapp_group_link",b.groupLink],["whatsapp_support_link",b.supportLink]]) if(typeof v==="string")
        await env.DB.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k,v.trim()).run();
      return json({ok:true});
    }
  }
  return env.ASSETS.fetch(req);
}
export default {fetch:route};
