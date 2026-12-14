import { canonicalOrderId } from './worker/checkout-context.mjs';
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { getWheelEligibility } from "./wheel-eligibility.mjs";
import { DemoWheelStore } from "./wheel-store.mjs";
import { wheelSvg } from "./wheel-svg.mjs";
import { fileURLToPath } from "node:url";
const wheelStore = new DemoWheelStore(process.env.WHEEL_DEMO_STORE || fileURLToPath(new URL("./.wheel-demo/state.json", import.meta.url)));

const shop = "direct-beauty-ol3u8zii.myshopify.com";
const { SHOPIFY_API_KEY: clientId, SHOPIFY_API_SECRET: secret } = process.env;
const origin = "https://" + shop;
let access;

function verified(header) {
  const [encodedHeader, payload, signature, extra] = (header ?? "").replace(/^Bearer /i, "").split(".");
  if (!payload || !signature || extra || !clientId || !secret) return false;
  try {
    const supplied = Buffer.from(signature, "base64url");
    const expected = createHmac("sha256", secret).update(encodedHeader + "." + payload).digest();
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;
    const token = JSON.parse(Buffer.from(payload, "base64url"));
    const now = Date.now() / 1000;
    return token.aud === clientId && new URL(token.dest.includes("://") ? token.dest : "https://" + token.dest).hostname === shop
      && Number.isFinite(token.exp) && token.exp > now && (token.nbf === undefined || token.nbf <= now + 5);
  } catch {
    return false;
  }
}

async function adminToken() {
  if (access?.until > Date.now()) return access.token;
  const response = await fetch(origin + "/admin/oauth/access_token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("Admin token request failed (" + response.status + ")");
  const data = await response.json();
  if (!data.access_token) throw Error("Admin token missing");
  access = { token: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 };
  return access.token;
}

async function orderEligibility(input) {
  const { orderId, checkoutToken } = input ?? {};
  if (typeof orderId !== "string" || !/^gid:\/\/shopify\/Order\/\d+$/.test(orderId) ||
      typeof checkoutToken !== "string" || !checkoutToken || checkoutToken.length > 512) {
    return { attempts: 0 };
  }
  const response = await fetch(origin + "/admin/api/2026-10/graphql.json", {
    method: "POST",
    headers: { "X-Shopify-Access-Token": await adminToken(), "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query WheelOrder($id: ID!) {
        order(id: $id) {
          checkoutToken test cancelledAt displayFinancialStatus
          subtotalPriceSet { presentmentMoney { amount currencyCode } }
        }
      }`,
      variables: { id: orderId },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const { data, errors } = await response.json();
  if (!response.ok || errors?.length || !data) throw Error("Order verification unavailable");
  return getWheelEligibility(data.order, checkoutToken);
}

createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const send = (status, data) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(data));
  };
  try {
    if (request.method === "GET" && path === "/wheel.svg") {
      const value = Number(new URL(request.url, "http://localhost").searchParams.get("sector") || 0);
      response.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=60" });
      response.end(wheelSvg(Number.isInteger(value) && value >= 0 && value < 16 ? value : 0));
      return;
    }
    if (request.method === "GET" && /^\/wheel-[0-5]\.png$/.test(path)) {
      const image = await readFile(new URL("./public" + path, import.meta.url));
      response.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" });
      response.end(image);
      return;
    }
    if (!["/api/wheel-eligibility", "/api/wheel-state", "/api/wheel-spin"].includes(path)) return send(200, { app: "IMEN Wheel Test" });
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    if (request.method === "OPTIONS") return response.writeHead(204).end();
    if (request.method !== "POST") return send(405, { error: "Method not allowed" });
    if (!verified(request.headers.authorization)) return send(401, { error: "Unauthorized" });

    request.setEncoding("utf8");
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 2048) return send(413, { error: "Request too large" });
    }
    let input;
    try {
      input = JSON.parse(body);
      if (input && typeof input === "object") input.orderId = canonicalOrderId(input.orderId);
    } catch {
      return send(400, { error: "Invalid JSON" });
    }
    const eligibility = await orderEligibility(input);
    if (path === "/api/wheel-eligibility" || eligibility.pending || !eligibility.attempts) return send(200, eligibility);
    if (path === "/api/wheel-spin" && (typeof input.requestId !== "string" || !/^[a-zA-Z0-9-]{8,128}$/.test(input.requestId))) return send(400, { error: "Invalid request id" });
    try {
      return send(200, await wheelStore.transact(input.orderId, eligibility.attempts, path === "/api/wheel-spin" ? input.requestId : undefined));
    } catch (error) {
      if (error.message === "No attempts remaining") return send(409, { error: "No attempts remaining" });
      throw error;
    }
  } catch (error) {
    console.warn(error.message);
    return send(503, { unavailable: true });
  }
}).listen(Number(process.env.BACKEND_PORT || process.env.PORT || 3100), "127.0.0.1");
