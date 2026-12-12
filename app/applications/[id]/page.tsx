import Link from "next/link";
import { notFound } from "next/navigation";
import { getCookie } from "@neup/core/helpers/cookie";
import { prisma } from "@neup/core/database/prisma";
import { ensureAccount } from "@neup/shared/account/self";
import { discoverMcpTools, type McpToolDefinition } from "@/services/mcp/client";
import { connectApplication } from "./connect-action";
import { getPublicAccountToken } from "@/services/request/auth";
import { Icon } from "@/app/ui-icon";
import { CardGroup, CardGroupItem } from "@/components/ui/card-group";

export const dynamic = "force-dynamic";

type McpEndpointEntry = { name: string; url: string; tools: McpToolDefinition[]; error?: string };

/** Turns an MCP function identifier into a readable title. */
function formatActionName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Extracts absolute MCP endpoint URLs from the application's JSONB endpoint list. */
function getMcpEndpoints(endpoints: unknown): Array<{ name: string; url: string }> {
  const entries = Array.isArray(endpoints)
    ? endpoints.map((value, index) => [String(index + 1), value] as const)
    : endpoints && typeof endpoints === "object"
      ? Object.entries(endpoints as Record<string, unknown>)
      : [];
  const discovered = new Map<string, { name: string; url: string }>();

  for (const [key, value] of entries) {
    if (typeof value === "string") {
      addMcpEndpoint(discovered, key, value);
      continue;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const endpoint = value as Record<string, unknown>;
    const url = [endpoint.url, endpoint.endpoint, endpoint.endpointUrl, endpoint.baseUrl, endpoint.mcp]
      .find((entry) => typeof entry === "string");
    if (typeof url !== "string") continue;
    const name = [endpoint.name, endpoint.label].find((entry) => typeof entry === "string");
    addMcpEndpoint(discovered, typeof name === "string" ? name : key, url);
  }

  return [...discovered.values()];
}

/** Adds a unique absolute HTTP endpoint from the application's endpoint list. */
function addMcpEndpoint(endpoints: Map<string, { name: string; url: string }>, name: string, value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (!endpoints.has(url.href)) endpoints.set(url.href, { name, url: url.href });
  } catch {
    // Ignore malformed and relative endpoint values.
  }
}

/** Loads an application and its integrations for the signed-in account. */
async function loadApplication(id: string) {
  try {
    const authAccountToken = await getPublicAccountToken(getCookie);
    const account = await ensureAccount(authAccountToken);
    const application = await prisma.application.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        category: true,
        instructions: true,
        endpoints: true,
        authMethod: true,
        moreDetails: true,
        displayImage: true,
        coverImage: true,
        _count: { select: { integrations: true } },
        integrations: {
          where: { account_id: account?.id ?? "" },
          select: { id: true, status: true, addedOn: true },
          orderBy: { addedOn: "desc" },
        },
      },
    });
    const mcpEndpoints = application ? getMcpEndpoints(application.endpoints) : [];
    const mcpServers = await Promise.all(mcpEndpoints.map(async (endpoint): Promise<McpEndpointEntry> => {
      if (!authAccountToken?.trim()) return { ...endpoint, tools: [], error: "Sign in to discover MCP functions." };
      try {
        return { ...endpoint, tools: await discoverMcpTools(endpoint.url, authAccountToken) };
      } catch (error) {
        return { ...endpoint, tools: [], error: error instanceof Error ? error.message : "Could not discover MCP functions." };
      }
    }));
    const isConnected = Boolean(application?.integrations.some((integration) => integration.status === "active"));
    return { application, mcpServers, isConnected, error: false };
  } catch {
    return { application: null, mcpServers: [], isConnected: false, error: true };
  }
}

/** Renders details for one application catalog entry. */
export default async function ApplicationDetailsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ connect?: string; connected?: string }> }) {
  const { id: rawId } = await params;
  const query = await searchParams;
  const applicationId = rawId.trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(applicationId)) notFound();

  const { application, mcpServers, isConnected, error } = await loadApplication(applicationId);
  if (!application && !error) notFound();

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-[min(calc(100%-60px),980px)] py-[39px] pb-[42px] max-[760px]:w-[min(calc(100%-40px),980px)] max-[760px]:pt-7 max-[600px]:w-[calc(100%-30px)] max-[600px]:pt-[22px]">
        {error || !application ? (
          <CardGroup><CardGroupItem className="flex min-h-[110px] items-center justify-center text-sm text-muted-foreground" role="status">Could not load this application. Check the database and try again.</CardGroupItem></CardGroup>
        ) : (
          <>
            <CardGroup className="mb-8">
              <CardGroupItem className="p-5 sm:p-6">
                {application.coverImage && <img src={application.coverImage} alt="" className="mb-5 h-44 w-full rounded-2xl object-cover" />}
                <div className="flex items-center gap-3">
                  {application.displayImage ? <img src={application.displayImage} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary/10 text-primary"><Icon name="code" size={20} /></span>}
                  <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{application.category}</span>
                </div>
                <h1 className="mb-0 mt-4 text-[clamp(32px,4vw,44px)] font-semibold leading-tight tracking-[-.045em] text-foreground">{application.name}</h1>
                <p className="mb-0 mt-2 max-w-3xl text-[15px] leading-6 text-muted-foreground">{application.description}</p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                {isConnected ? (
                  <span className="rounded-lg bg-success/10 px-4 py-2 text-sm font-semibold text-success">Connected</span>
                ) : (
                  <form action={connectApplication}>
                    <input type="hidden" name="applicationId" value={application.id} />
                    <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">Connect to application</button>
                  </form>
                )}
                {query.connect === "signin" && <p className="m-0 text-sm text-warning" role="status">Sign in to connect this application.</p>}
                {query.connected === "1" && <p className="m-0 text-sm text-success" role="status">Application connected to your account.</p>}
                </div>
              </CardGroupItem>
            </CardGroup>

            <section aria-labelledby="application-mcp-heading">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="application-mcp-heading" className="mb-0 text-2xl font-semibold tracking-tight text-foreground">Available actions</h2>
                  <p className="mb-0 mt-1 text-sm leading-6 text-muted-foreground">Actions this application can perform through its connected endpoints.</p>
                </div>
                <span className="grid h-8 min-w-8 place-items-center rounded-full bg-muted px-2 text-sm font-semibold tabular-nums text-muted-foreground">{mcpServers.reduce((count, server) => count + server.tools.length, 0)}</span>
              </div>
              {mcpServers.length === 0 ? (
                <CardGroup><CardGroupItem className="flex min-h-[100px] items-center justify-center text-sm text-muted-foreground">No MCP endpoints are listed for this application.</CardGroupItem></CardGroup>
              ) : (
                <CardGroup>
                  {mcpServers.flatMap((server) => server.tools.map((tool) => ({ server, tool }))).map(({ server, tool }) => (
                    <CardGroupItem key={`${server.url}:${tool.name}`} className="px-4 py-4">
                      <h3 className="mb-0 text-base font-semibold text-foreground">{formatActionName(tool.name)}</h3>
                      <p className="mb-0 mt-1.5 text-sm leading-6 text-muted-foreground">{tool.description}</p>
                    </CardGroupItem>
                  ))}
                  {mcpServers.filter((server) => server.error).map((server) => (
                    <CardGroupItem key={server.url} className="text-sm text-warning">{server.name}: {server.error}</CardGroupItem>
                  ))}
                  {mcpServers.some((server) => !server.error && server.tools.length === 0) && mcpServers.every((server) => server.tools.length === 0) && (
                    <CardGroupItem className="text-sm text-muted-foreground">These endpoints returned no MCP functions.</CardGroupItem>
                  )}
                </CardGroup>
              )}
            </section>
          </>
        )}
      </div>
    </section>
  );
}
