import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod/v4";

export type JobLinksMcpOperation = "profiles" | "save-route" | "pause-route" | "run-route" | "run-routes" | "run-due";
type Invoke = (operation: JobLinksMcpOperation, ...args: unknown[]) => Promise<unknown>;
const profileId = z.string().uuid().describe("The profile UUID returned by list_job_link_profiles.");
const importDate = z.iso.date().optional().describe("Selected Workfolio date. Defaults to today in each profile's time zone.");

function tools(version: string, invoke: Invoke) {
  const mcp = new McpServer({ name: "workfolio-job-links", version });
  const result = async (operation: JobLinksMcpOperation, ...args: unknown[]) => {
    try {
      const value = await invoke(operation, ...args);
      const structuredContent = Array.isArray(value) ? { profiles: value } : { result: value };
      return { structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: (error as Error).message }] };
    }
  };
  mcp.registerTool("list_job_link_profiles", {
    description: "List Workfolio profiles, saved Job Links routes, and each import's current status, latest results, or error. Check this tool after queuing imports. Match profile names to IDs before making changes.",
    annotations: { readOnlyHint: true },
  }, () => result("profiles"));
  mcp.registerTool("import_profile_job_links_now", {
    description: "Queue one profile's saved route and copy its source rows like Copy clipboard. A busy profile's request waits and starts automatically. Use list_job_link_profiles for status, or import_job_links_for_profiles_now for multiple profiles.",
    inputSchema: { profileId, date: importDate },
    annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, input => result("run-route", input.profileId, input.date));
  mcp.registerTool("import_job_links_for_profiles_now", {
    description: "Queue saved routes for multiple profiles in one request. Workfolio copies source rows and submits the saved workflows after the group's imports finish. Use list_job_link_profiles for progress and confirmed counts.",
    inputSchema: { profileIds: z.array(profileId).min(1).max(100), date: importDate },
    annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, input => result("run-routes", input.profileIds, input.date));
  mcp.registerTool("save_job_links_route", {
    description: "Route columns B through F from a separate source Google Sheet into an existing profile's Links tab. Save a daily time or use null for manual runs.",
    inputSchema: {
      profileId,
      source: z.object({
        sheet: z.string().min(1).max(2000).describe("Source Google Sheets URL or spreadsheet ID."),
        tab: z.string().min(1).max(100).optional().describe("Exact source tab. Optional when the URL supplies a gid or the sheet has just one tab."),
        firstRow: z.number().int().min(1).optional().describe("First source row to read. Defaults to row 1."),
        runWorkflow: z.boolean().describe("Run the normal Copy clipboard workflow for the selected date when new rows are imported."),
      }),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().describe("24-hour daily time, or null for manual runs only."),
      timeZone: z.string().min(1).max(100).optional().describe("IANA time zone. Defaults to the profile's time zone."),
    },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, ({ profileId, ...input }) => result("save-route", profileId, input));
  mcp.registerTool("pause_daily_job_links", {
    description: "Pause automatic daily imports for a profile while keeping the saved route available for manual runs.",
    inputSchema: { profileId },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, input => result("pause-route", input.profileId));
  return mcp;
}

export function startJobLinksMcp(options: { port: number; token: string; version: string; invoke: Invoke }) {
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error("Invalid Workfolio MCP port.");
  if (!/^[A-Za-z0-9._~-]{32,512}$/.test(options.token)) throw new Error("Use a Workfolio MCP token of at least 32 URL-safe characters.");
  const token = Buffer.from(options.token);
  const host = "127.0.0.1";
  const server = createServer(async (request, response) => {
    if (request.url !== "/mcp") { response.writeHead(404).end(); return; }
    const origin = "http://" + host + ":" + request.socket.localPort;
    if (request.headers.host !== origin.slice(7) || (request.headers.origin && request.headers.origin !== origin)) {
      response.writeHead(403).end(); return;
    }
    const header = request.headers["x-workfolio-mcp-token"];
    const provided = Buffer.from(typeof header === "string" ? header : "");
    if (provided.length !== token.length || !timingSafeEqual(provided, token)) {
      response.writeHead(401).end(); return;
    }
    if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }).end(); return; }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 32768 });
    const mcp = tools(options.version, options.invoke);
    response.once("close", () => { void mcp.close(); });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  server.listen(options.port, host);
  return server;
}
