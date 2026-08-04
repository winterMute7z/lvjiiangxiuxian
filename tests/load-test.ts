import { spawn } from "node:child_process";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { Agent, request } from "node:http";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const port = Number(process.env.LOAD_PORT || 3003);
const connections = Number(process.env.LOAD_CONNECTIONS || 1_000);
const duration = Number(process.env.LOAD_DURATION_SECONDS || 10);
const maxP99Ms = Number(process.env.LOAD_MAX_P99_MS || 2_500);
const databasePath = join(process.cwd(), "data", "load-test.db");
const baseUrl = `http://127.0.0.1:${port}`;

for (const suffix of ["", "-shm", "-wal"]) {
  const file = `${databasePath}${suffix}`;
  if (existsSync(file)) unlinkSync(file);
}

const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    NODE_ENV: "production",
    DATABASE_PATH: databasePath,
    ADMIN_USERNAME: "load-admin",
    ADMIN_PASSWORD: "load-test-password",
    VISITOR_HASH_SALT: "load-test-salt",
    PUBLIC_CACHE_TTL_MS: "1000",
    TRUST_PROXY: "1"
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The child process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`负载测试服务启动失败\n${serverOutput}`);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function publicRequest(agent: Agent, visitorId: string) {
  const startedAt = performance.now();
  return new Promise<{ bytes: number; latency: number; statusCode: number }>((resolve, reject) => {
    const outgoing = request(`${baseUrl}/api/public`, {
      agent,
      headers: {
        "accept-encoding": "gzip",
        "x-visitor-id": visitorId
      }
    }, (response) => {
      let bytes = 0;
      response.on("data", (chunk) => { bytes += chunk.length; });
      response.on("end", () => resolve({
        bytes,
        latency: performance.now() - startedAt,
        statusCode: response.statusCode || 0
      }));
    });
    outgoing.setTimeout(5_000, () => outgoing.destroy(new Error("request timeout")));
    outgoing.on("error", reject);
    outgoing.end();
  });
}

try {
  await waitForServer();
  const warmupResponse = await fetch(`${baseUrl}/api/public`, {
    headers: { "x-visitor-id": "load-test-visitor-000000000000" }
  });
  assert(warmupResponse.ok, "公开榜单预热请求失败");
  assert(warmupResponse.headers.get("cache-control") === "private, no-store", "公开榜单必须禁止共享缓存");

  const jsAsset = readdirSync(join(process.cwd(), "dist", "assets"))
    .find((file) => /^index-.*\.js$/.test(file));
  assert(jsAsset, "未找到生产 JavaScript 文件，请先执行 npm run build");
  const assetResponse = await fetch(`${baseUrl}/assets/${jsAsset}`, {
    headers: { "accept-encoding": "gzip" }
  });
  await assetResponse.arrayBuffer();
  assert(assetResponse.headers.get("content-encoding") === "gzip", "生产静态资源未启用 gzip 压缩");
  assert(assetResponse.headers.get("cache-control")?.includes("immutable"), "哈希静态资源未启用长期缓存");

  const agent = new Agent({ keepAlive: true, maxSockets: connections });
  const latencies: number[] = [];
  let totalRequests = 0;
  let totalBytes = 0;
  let errors = 0;
  let timeouts = 0;
  let non2xx = 0;
  const startedAt = performance.now();
  const endsAt = Date.now() + duration * 1_000;

  await Promise.all(Array.from({ length: connections }, async (_, index) => {
    const visitorId = `load-test-visitor-${String(index).padStart(6, "0")}`;
    while (Date.now() < endsAt) {
      try {
        const result = await publicRequest(agent, visitorId);
        totalRequests += 1;
        totalBytes += result.bytes;
        latencies.push(result.latency);
        if (result.statusCode < 200 || result.statusCode >= 300) non2xx += 1;
      } catch (error) {
        errors += 1;
        if (error instanceof Error && error.message.includes("timeout")) timeouts += 1;
      }
    }
  }));
  agent.destroy();

  const elapsedSeconds = (performance.now() - startedAt) / 1_000;
  const sortedLatencies = latencies.sort((left, right) => left - right);
  const percentile = (value: number) => sortedLatencies[Math.max(0, Math.ceil(sortedLatencies.length * value) - 1)] || 0;
  const latencyAverage = sortedLatencies.length
    ? sortedLatencies.reduce((sum, value) => sum + value, 0) / sortedLatencies.length
    : 0;

  const summary = {
    connections,
    durationSeconds: duration,
    requestsPerSecond: Math.round(totalRequests / elapsedSeconds),
    totalRequests,
    latencyAverageMs: Math.round(latencyAverage),
    latencyP99Ms: Math.round(percentile(0.99)),
    latencyMaxMs: Math.round(sortedLatencies.at(-1) || 0),
    throughputAverageBytesPerSecond: Math.round(totalBytes / elapsedSeconds),
    errors,
    timeouts,
    non2xx,
    staticCompression: assetResponse.headers.get("content-encoding"),
    staticCache: assetResponse.headers.get("cache-control")
  };

  console.log(JSON.stringify(summary, null, 2));

  if (errors > 0 || timeouts > 0 || non2xx > 0) {
    throw new Error("1000 连接负载测试出现请求错误或超时");
  }
  if (summary.latencyP99Ms > maxP99Ms) {
    throw new Error(`P99 延迟 ${summary.latencyP99Ms}ms 超过阈值 ${maxP99Ms}ms`);
  }
} finally {
  server.kill("SIGTERM");
}
