const http = require("http");
const { URL } = require("url");

const PORT = process.env.PORT || 8080;
const REQUEST_TIMEOUT_MS = 8000;

const ROUTES = [
  { prefix: "/api/users", targetOrigin: "http://user-service:8080" },
  { prefix: "/api/orders", targetOrigin: "http://order-service:8080" },
  { prefix: "/api/products", targetOrigin: "http://product-service:8080" },
];

function getRoute(pathname) {
  return ROUTES.find(({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function getForwardPath(pathname, prefix) {
  const stripped = pathname.slice(prefix.length);
  return stripped.length > 0 ? stripped : "/";
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const route = getRoute(reqUrl.pathname);

  if (reqUrl.pathname === "/health") {
    sendJson(res, 200, { status: "healthy", service: "api-gateway" });
    return;
  }

  if (!route) {
    sendJson(res, 404, {
      error: "Route not found",
      message: "Use /api/users, /api/orders, or /api/products",
    });
    return;
  }

  const forwardPath = getForwardPath(reqUrl.pathname, route.prefix);
  const targetUrl = `${route.targetOrigin}${forwardPath}${reqUrl.search}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const headers = { ...req.headers };
  delete headers.host;

  fetch(targetUrl, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req,
    signal: controller.signal,
    duplex: "half",
  })
    .then(async (upstreamRes) => {
      clearTimeout(timeout);
      const responseBody = Buffer.from(await upstreamRes.arrayBuffer());
      const responseHeaders = {};
      upstreamRes.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      res.writeHead(upstreamRes.status, responseHeaders);
      res.end(responseBody);
    })
    .catch((error) => {
      clearTimeout(timeout);
      const isTimeout = error && error.name === "AbortError";
      sendJson(res, isTimeout ? 504 : 502, {
        error: isTimeout ? "Upstream timeout" : "Bad gateway",
        message: error.message,
      });
    });
});

server.listen(PORT, () => {
  console.log(`api-gateway listening on :${PORT}`);
});
