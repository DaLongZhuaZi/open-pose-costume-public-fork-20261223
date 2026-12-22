#!/usr/bin/env node
// open-pose-costume stdio MCP server（零依赖，手写 JSON-RPC）。
// 环境变量：OPC_BASE_URL（默认 http://210.126.232.128:38001）、
// OPC_MCP_TOKEN（推荐）或 OPC_SITE_PASSWORD（二者一）。
import { createInterface } from 'node:readline';
import { createToolCaller, handleMcpMessage } from '../server/mcp-core.mjs';

const caller = createToolCaller({
  baseUrl: process.env.OPC_BASE_URL || 'http://210.126.232.128:38001',
  token: process.env.OPC_MCP_TOKEN || '',
  password: process.env.OPC_SITE_PASSWORD || '',
  allowLocalFiles: true,
});

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
    return;
  }
  const messages = Array.isArray(message) ? message : [message];
  const replies = [];
  for (const item of messages) {
    const reply = await handleMcpMessage(item, caller);
    if (reply) replies.push(reply);
  }
  if (replies.length)
    process.stdout.write(`${JSON.stringify(Array.isArray(message) ? replies : replies[0])}\n`);
});
