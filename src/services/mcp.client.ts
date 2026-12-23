import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'path';

interface McpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

let mcpClient: Client | null = null;
let discoveredTools: McpTool[] = [];
let currentAuthToken: string | null = null;

export function setCurrentToken(token: string): void {
  currentAuthToken = token;
}

export async function initMcpClient(): Promise<void> {
  const serverPath = process.env.MCP_SERVER_PATH;

  if (!serverPath) {
    throw new Error('MCP_SERVER_PATH is not set in environment.');
  }

  const resolvedPath = path.resolve(serverPath);
  const mcpCwd = path.dirname(path.dirname(resolvedPath)); // da dist/index.js → root del server MCP

  const transport = new StdioClientTransport({
    command: 'node',
    args: [resolvedPath],
    cwd: mcpCwd,
    env: Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
    ),
  });

  mcpClient = new Client(
    { name: 'myworkout-orchestrator', version: '1.0.0' },
    { capabilities: {} }
  );

  await mcpClient.connect(transport);

  const result = await mcpClient.listTools();
  discoveredTools = result.tools as McpTool[];

  console.log(`[MCP] Discovered ${discoveredTools.length} tools:`, discoveredTools.map(t => t.name));
}

export function getDiscoveredTools(): McpTool[] {
  return discoveredTools.map(t => {
    const schema = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    if (!schema.properties?.auth_token) return t;

    const { auth_token: _, ...properties } = schema.properties;
    return {
      ...t,
      inputSchema: {
        ...schema,
        properties,
        required: (schema.required ?? []).filter((r: string) => r !== 'auth_token'),
      },
    };
  });
}

export async function callTool(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  if (!mcpClient) {
    throw new Error('MCP client is not initialised.');
  }

  const enrichedArgs = currentAuthToken
    ? { ...args, auth_token: currentAuthToken }
    : args;

  console.log(`[MCP] Calling tool: ${name}`, args);
  const result = await mcpClient.callTool({ name, arguments: enrichedArgs });
  console.log(`[MCP] Tool result for ${name}:`, result.content);

  return result.content;
}
