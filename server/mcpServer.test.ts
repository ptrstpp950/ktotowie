import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeckStore } from './deckStore.js';
import { createMcpRouter, deriveClerkFrontendApiUrl } from './mcpServer.js';
import { LocalFileStorage } from './storage.js';

async function startTestServer(deckStore: DeckStore, userIdRef: { current: string | null }) {
  const app = express();
  app.use(express.json());
  app.use(
    createMcpRouter({
      deckStore,
      clerkPublishableKey: 'pk_live_Y2xlcmsua3RvdG93aWUucGwk',
      resolveUserId: () => userIdRef.current
    })
  );
  app.get('/mcp', (_req, res) => {
    res.type('html').send('<html><body>MCP Guide SPA</body></html>');
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Expected numeric port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
}

async function mcpCall(baseUrl: string, method: string, params?: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      ...(params ? { params } : {})
    })
  });
  const text = await res.text();
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const dataLine = text
      .split('\n')
      .find((line) => line.startsWith('data: '));
    return {
      status: res.status,
      headers: res.headers,
      body: dataLine ? JSON.parse(dataLine.slice(6)) : null
    };
  }
  return {
    status: res.status,
    headers: res.headers,
    body: text ? JSON.parse(text) : null
  };
}

describe('mcpServer', () => {
  let tmpDir: string;
  let deckStore: DeckStore;
  let userIdRef: { current: string | null };
  let srv: Awaited<ReturnType<typeof startTestServer>>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ktw-mcp-test-'));
    deckStore = new DeckStore(new LocalFileStorage(tmpDir));
    userIdRef = { current: null };
    srv = await startTestServer(deckStore, userIdRef);
  });

  afterEach(async () => {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('derives Clerk Frontend API URL from publishable key', () => {
    expect(deriveClerkFrontendApiUrl('pk_live_Y2xlcmsua3RvdG93aWUucGwk')).toBe(
      'https://clerk.ktotowie.pl'
    );
    expect(deriveClerkFrontendApiUrl(undefined)).toBeNull();
  });

  it('serves RFC 9728 OAuth protected resource metadata', async () => {
    const res = await fetch(`${srv.baseUrl}/.well-known/oauth-protected-resource`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      resource: string;
      authorization_servers: string[];
      bearer_methods_supported: string[];
    };
    expect(json.resource).toBe(`${srv.baseUrl}/mcp`);
    expect(json.authorization_servers).toEqual(['https://clerk.ktotowie.pl']);
    expect(json.bearer_methods_supported).toEqual(['header']);
  });

  it('rejects unauthenticated /mcp requests with 401 and WWW-Authenticate', async () => {
    const res = await mcpCall(srv.baseUrl, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(
      `resource_metadata="${srv.baseUrl}/.well-known/oauth-protected-resource"`
    );
  });

  it('passes browser GET /mcp (Accept: text/html) through to the instruction page', async () => {
    const htmlRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'GET',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    });
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('MCP Guide SPA');

    // MCP client GET (Accept: text/event-stream) still gets OAuth 401 challenge
    const sseRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' }
    });
    expect(sseRes.status).toBe(401);
  });

  it('allows authenticated user to create, list, append questions, and enforces owner isolation', async () => {
    userIdRef.current = 'user_alice';

    const listTools = await mcpCall(srv.baseUrl, 'tools/list');
    expect(listTools.status).toBe(200);
    const toolNames = (listTools.body.result.tools as { name: string }[]).map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining(['list_my_decks', 'get_deck', 'create_deck', 'add_questions', 'delete_question', 'delete_deck'])
    );

    const created = await mcpCall(srv.baseUrl, 'tools/call', {
      name: 'create_deck',
      arguments: {
        name: 'Quiz o Wiedźminie',
        categories: [
          {
            name: 'Postacie',
            emoji: '🐺',
            questions: [
              {
                question: 'Jak ma na imię koń Geralta?',
                options: ['Płotka', 'Kasztanka', 'Bucefał', 'Cień'],
                correctIndex: 0
              }
            ]
          }
        ]
      }
    });
    expect(created.status).toBe(200);
    const createdPayload = JSON.parse(created.body.result.content[0].text) as {
      ok: boolean;
      deck: { id: string; questionCount: number };
    };
    expect(createdPayload.ok).toBe(true);
    expect(createdPayload.deck.questionCount).toBe(1);

    const deckId = createdPayload.deck.id;

    // Append another question to the same category
    const appended = await mcpCall(srv.baseUrl, 'tools/call', {
      name: 'add_questions',
      arguments: {
        deckId,
        categoryName: 'postacie',
        questions: [
          {
            question: 'Z jakiej szkoły pochodzi Geralt?',
            options: ['Kota', 'Wilka', 'Gryfa', 'Niedźwiedzia'],
            correctIndex: 1
          }
        ]
      }
    });
    const appendedPayload = JSON.parse(appended.body.result.content[0].text) as {
      ok: boolean;
      deck: { questionCount: number };
    };
    expect(appendedPayload.ok).toBe(true);
    expect(appendedPayload.deck.questionCount).toBe(2);

    // Bob must NOT see or read Alice's deck
    userIdRef.current = 'user_bob';
    const bobList = await mcpCall(srv.baseUrl, 'tools/call', {
      name: 'list_my_decks',
      arguments: {}
    });
    const bobDecks = JSON.parse(bobList.body.result.content[0].text) as { decks: unknown[] };
    expect(bobDecks.decks).toHaveLength(0);

    const bobGet = await mcpCall(srv.baseUrl, 'tools/call', {
      name: 'get_deck',
      arguments: { deckId }
    });
    expect(bobGet.body.result.isError).toBe(true);
  });
});
