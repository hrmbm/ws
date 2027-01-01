#!/usr/bin/env node
// HR&GA Workspace MCP Gateway (stdio JSON-RPC 2.0) for Hermes Agent on VPS
// Requires: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, HRGA_AGENT_TOKEN, HRGA_REPORTS_DIR
import crypto from 'node:crypto';
import readline from 'node:readline';
import { createClient } from '@supabase/supabase-js';
import {
  SlidingRateLimiter,
  loadRuntimePolicy,
  evaluateToolAccess,
  writeStrictAuditLog
} from './policy.mjs';
import { buildToolRegistry } from './tools.mjs';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'hrga-workspace-mcp', version: '1.0.0' };

const supabaseUrl = String(process.env.SUPABASE_URL || '').trim();
const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const envAgentToken = String(process.env.HRGA_AGENT_TOKEN || '').trim();

const supabase = supabaseUrl && serviceKey
  ? createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
  : null;

const rateLimiter = new SlidingRateLimiter(Number(process.env.HRGA_MCP_RATE_LIMIT_PER_MIN) || 30);
const tools = buildToolRegistry();
const toolByName = new Map(tools.map(t => [t.name, t]));

function sendJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendError(id, code, message) {
  sendJson({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleToolCall(id, params = {}) {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  const toolName = String(params.name || '').trim();
  const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
  const tool = toolByName.get(toolName);

  if (!tool) {
    await writeStrictAuditLog({
      supabase,
      actorLabel: 'unknown',
      module: 'agent',
      action: toolName || 'unknown_tool',
      status: 'blocked',
      summary: `Tool tidak dikenal: ${toolName}`,
      riskTier: 'T3',
      requestId,
      policyReason: 'Tool tidak terdaftar di registry MCP.',
      durationMs: Date.now() - startedAt
    });
    return sendError(id, -32601, `Unknown tool: ${toolName}`);
  }

  const runtimePolicy = await loadRuntimePolicy({ supabase, envAgentToken });
  const actorLabel = runtimePolicy.tokenInfo?.label || 'hermes-vps';
  const isCommit = tool.accessKind === 'write' && Boolean(args.previewId) && args.dryRun === false;
  const evalRes = evaluateToolAccess({ tool, runtimePolicy, rateLimiter, isCommit });

  if (!evalRes.allowed) {
    await writeStrictAuditLog({
      supabase,
      actorLabel,
      module: tool.module,
      action: tool.action,
      status: 'blocked',
      summary: `[DITOLAK] ${tool.name}`,
      details: { tool: tool.name, args },
      riskTier: tool.riskTier,
      requestId,
      policyReason: evalRes.reason,
      durationMs: Date.now() - startedAt
    });
    return sendJson({
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ ok: false, blocked: true, error: evalRes.reason, reason: evalRes.reason }) }]
      }
    });
  }

  try {
    const out = await tool.handler(args, { supabase, runtimePolicy, requestId });
    await writeStrictAuditLog({
      supabase,
      actorLabel,
      module: tool.module,
      action: tool.action,
      status: out.auditStatus || 'success',
      summary: out.summary || `${tool.module}: ${tool.action}`,
      targetType: out.targetType || '',
      targetId: out.targetId || '',
      details: { tool: tool.name, args },
      riskTier: tool.riskTier,
      requestId,
      policyReason: out.policyReason || null,
      durationMs: Date.now() - startedAt,
      beforeAfterDiff: out.diff || null
    });
    return sendJson({
      jsonrpc: '2.0',
      id,
      result: {
        isError: out.auditStatus === 'blocked' || out.auditStatus === 'failed',
        content: [{ type: 'text', text: JSON.stringify(out.data ?? out, null, 2) }]
      }
    });
  } catch (err) {
    const errMsg = String(err?.message || err);
    await writeStrictAuditLog({
      supabase,
      actorLabel,
      module: tool.module,
      action: tool.action,
      status: 'failed',
      summary: `[GAGAL] ${tool.name}`,
      errorMessage: errMsg,
      details: { tool: tool.name, args },
      riskTier: tool.riskTier,
      requestId,
      durationMs: Date.now() - startedAt
    });
    return sendJson({
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: errMsg }) }]
      }
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return sendError(null, -32700, 'Parse error');
  }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return sendJson({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      }
    });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'ping') return sendJson({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') {
    return sendJson({
      jsonrpc: '2.0',
      id,
      result: {
        tools: tools.map(t => ({
          name: t.name,
          description: `[${t.riskTier} · ${t.module}] ${t.description}`,
          inputSchema: t.inputSchema
        }))
      }
    });
  }
  if (method === 'tools/call') {
    return void handleToolCall(id, params);
  }
  if (id !== undefined) {
    return sendError(id, -32601, `Method not found: ${method}`);
  }
});
