import { webcrypto } from 'node:crypto';
import express from 'express';
import { getAuth } from '@clerk/express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { DeckStore, DeckValidationError } from './deckStore.js';
import type { CustomDeck } from '../shared/types.js';

if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true
  });
}

export interface McpRouterOptions {
  deckStore: DeckStore;
  clerkPublishableKey?: string;
  resolveUserId?: (req: express.Request) => Promise<string | null> | string | null;
}

const QuestionInputSchema = z.object({
  question: z.string().min(1).describe('Treść pytania po polsku (lub w języku quizu)'),
  options: z
    .tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)])
    .describe('Dokładnie 4 odpowiedzi: [A, B, C, D]'),
  correctIndex: z
    .number()
    .int()
    .min(0)
    .max(3)
    .describe('Indeks poprawnej odpowiedzi: 0=A, 1=B, 2=C, 3=D')
});

const CategoryInputSchema = z.object({
  name: z.string().min(1).describe('Nazwa kategorii, np. "Wiedźmin" albo "Kino lat 90."'),
  emoji: z.string().min(1).max(8).optional().describe('Opcjonalne emoji kategorii, np. "🎬"'),
  questions: z.array(QuestionInputSchema).min(1).describe('Lista pytań w tej kategorii')
});

export function deriveClerkFrontendApiUrl(publishableKey?: string): string | null {
  if (!publishableKey) return null;
  const match = publishableKey.match(/^pk_(?:live|test)_(.+)$/);
  if (!match) return null;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8').replace(/\$$/, '').trim();
    if (!decoded || !decoded.includes('.')) return null;
    return `https://${decoded}`;
  } catch {
    return null;
  }
}

function getPublicOrigin(req: express.Request): string {
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = forwardedHost || req.get('host') || 'ktotowie.pl';
  return `${proto}://${host}`;
}

function defaultResolveUserId(req: express.Request): string | null {
  try {
    const auth = getAuth(req, { acceptsToken: ['oauth_token', 'session_token'] });
    if (!auth.isAuthenticated) return null;
    if (auth.tokenType === 'oauth_token') {
      return auth.subject ?? null;
    }
    if (auth.tokenType === 'session_token') {
      return auth.userId ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function formatDeckSummary(deck: CustomDeck) {
  return {
    id: deck.id,
    name: deck.name,
    description: deck.description ?? null,
    categories: deck.categories.map((c) => ({
      id: c.id,
      name: c.name,
      emoji: c.emoji,
      questionCount: c.questions.length
    })),
    questionCount: deck.categories.reduce((sum, c) => sum + c.questions.length, 0),
    updatedAt: deck.updatedAt,
    submittedToAdminAt: deck.submittedToAdminAt ?? null
  };
}

function textResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }]
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }]
  };
}

export function createUserMcpServer(deckStore: DeckStore, userId: string): McpServer {
  const server = new McpServer({
    name: 'kto-to-wie',
    version: '1.0.0'
  });

  server.registerTool(
    'list_my_decks',
    {
      title: 'Lista moich baz pytań',
      description:
        'Zwraca listę wszystkich prywatnych baz pytań (quizów) zalogowanego użytkownika w grze Kto to wie.'
    },
    async () => {
      const decks = await deckStore.listByOwner(userId);
      return textResult({ decks });
    }
  );

  server.registerTool(
    'get_deck',
    {
      title: 'Pobierz szczegóły bazy pytań',
      description: 'Zwraca pełną zawartość (kategorie i pytania) wskazanej prywatnej bazy użytkownika.',
      inputSchema: {
        deckId: z.string().min(1).describe('ID bazy pytań z list_my_decks')
      }
    },
    async ({ deckId }) => {
      const deck = await deckStore.get(deckId);
      if (!deck || deck.ownerId !== userId) {
        return errorResult('Nie znaleziono bazy pytań o podanym ID na Twoim koncie.');
      }
      return textResult({ deck });
    }
  );

  server.registerTool(
    'create_deck',
    {
      title: 'Utwórz nową bazę pytań',
      description:
        'Tworzy nową prywatną bazę pytań (quiz) dla zalogowanego użytkownika w grze Kto to wie. Każde pytanie musi mieć dokładnie 4 odpowiedzi i indeks poprawnej (0-3).',
      inputSchema: {
        name: z.string().min(1).describe('Nazwa quizu, np. "Wiedźmin — quiz domowy"'),
        description: z.string().optional().describe('Opcjonalny krótki opis quizu'),
        categories: z.array(CategoryInputSchema).min(1).describe('Kategorie z pytaniami (min. 1)')
      }
    },
    async ({ name, description, categories }) => {
      try {
        const deck = await deckStore.create({
          name,
          description,
          ownerId: userId,
          categories
        });
        return textResult({
          ok: true,
          message: `Utworzono bazę „${deck.name}” (${deck.categories.reduce((s, c) => s + c.questions.length, 0)} pytań). Jest już dostępna w /decks i w Lobby gry.`,
          deck: formatDeckSummary(deck)
        });
      } catch (err) {
        if (err instanceof DeckValidationError) {
          return errorResult(err.message);
        }
        return errorResult('Nie udało się utworzyć bazy pytań.');
      }
    }
  );

  server.registerTool(
    'add_questions',
    {
      title: 'Dodaj pytania do istniejącej bazy',
      description:
        'Dopisuje nowe pytania do istniejącej bazy użytkownika. Jeśli podana kategoria już istnieje (porównanie bez wielkości liter), pytania trafią do niej; w przeciwnym razie utworzy nową kategorię w tej bazie.',
      inputSchema: {
        deckId: z.string().min(1).describe('ID istniejącej bazy pytań'),
        categoryName: z.string().min(1).describe('Nazwa kategorii, do której dopisać pytania'),
        categoryEmoji: z.string().min(1).max(8).optional().describe('Emoji (dla nowej kategorii)'),
        questions: z.array(QuestionInputSchema).min(1).describe('Pytania do dopisania')
      }
    },
    async ({ deckId, categoryName, categoryEmoji, questions }) => {
      const existing = await deckStore.get(deckId);
      if (!existing || existing.ownerId !== userId) {
        return errorResult('Nie znaleziono bazy pytań o podanym ID na Twoim koncie.');
      }

      const normalizedTarget = categoryName.trim().toLowerCase();
      let matched = false;
      const updatedCategories = existing.categories.map((cat) => {
        if (!matched && cat.name.trim().toLowerCase() === normalizedTarget) {
          matched = true;
          return {
            id: cat.id,
            name: cat.name,
            emoji: cat.emoji,
            questions: [...cat.questions, ...questions]
          };
        }
        return {
          id: cat.id,
          name: cat.name,
          emoji: cat.emoji,
          questions: cat.questions
        };
      });

      if (!matched) {
        updatedCategories.push({
          id: undefined as unknown as string,
          name: categoryName.trim(),
          emoji: categoryEmoji?.trim() || '📚',
          questions: questions.map((q) => ({
            id: undefined as unknown as string,
            question: q.question,
            options: q.options,
            correctIndex: q.correctIndex as 0 | 1 | 2 | 3
          }))
        });
      }

      try {
        const updated = await deckStore.update(deckId, {
          name: existing.name,
          description: existing.description,
          ownerId: userId,
          categories: updatedCategories
        });
        if (!updated) {
          return errorResult('Nie udało się zaktualizować bazy pytań.');
        }
        return textResult({
          ok: true,
          addedCount: questions.length,
          deck: formatDeckSummary(updated)
        });
      } catch (err) {
        if (err instanceof DeckValidationError) {
          return errorResult(err.message);
        }
        return errorResult('Nie udało się dodać pytań.');
      }
    }
  );

  server.registerTool(
    'delete_question',
    {
      title: 'Usuń pytanie z bazy',
      description: 'Usuwa pojedyncze pytanie o podanym ID z prywatnej bazy użytkownika.',
      inputSchema: {
        deckId: z.string().min(1).describe('ID bazy pytań'),
        questionId: z.string().min(1).describe('ID pytania do usunięcia (z get_deck)')
      }
    },
    async ({ deckId, questionId }) => {
      const existing = await deckStore.get(deckId);
      if (!existing || existing.ownerId !== userId) {
        return errorResult('Nie znaleziono bazy pytań o podanym ID na Twoim koncie.');
      }

      let found = false;
      const updatedCategories = existing.categories
        .map((cat) => {
          const filtered = cat.questions.filter((q) => {
            if (q.id === questionId) {
              found = true;
              return false;
            }
            return true;
          });
          return { ...cat, questions: filtered };
        })
        .filter((cat) => cat.questions.length > 0);

      if (!found) {
        return errorResult('Nie znaleziono pytania o podanym ID w tej bazie.');
      }
      if (updatedCategories.length === 0) {
        return errorResult('Nie można usunąć jedynego pytania w bazie. Użyj delete_deck, aby usunąć całą bazę.');
      }

      const updated = await deckStore.update(deckId, {
        name: existing.name,
        description: existing.description,
        ownerId: userId,
        categories: updatedCategories
      });
      return textResult({
        ok: true,
        deck: updated ? formatDeckSummary(updated) : null
      });
    }
  );

  server.registerTool(
    'delete_deck',
    {
      title: 'Usuń bazę pytań',
      description: 'Trwale usuwa wskazaną prywatną bazę pytań użytkownika.',
      inputSchema: {
        deckId: z.string().min(1).describe('ID bazy pytań do usunięcia')
      }
    },
    async ({ deckId }) => {
      const existing = await deckStore.get(deckId);
      if (!existing || existing.ownerId !== userId) {
        return errorResult('Nie znaleziono bazy pytań o podanym ID na Twoim koncie.');
      }
      await deckStore.delete(deckId);
      return textResult({ ok: true, deletedDeckId: deckId });
    }
  );

  server.registerTool(
    'submit_deck_for_review',
    {
      title: 'Zgłoś bazę do admina',
      description: 'Zgłasza prywatną bazę użytkownika do weryfikacji przez administratora Kto to wie.',
      inputSchema: {
        deckId: z.string().min(1).describe('ID bazy pytań do zgłoszenia')
      }
    },
    async ({ deckId }) => {
      const existing = await deckStore.get(deckId);
      if (!existing || existing.ownerId !== userId) {
        return errorResult('Nie znaleziono bazy pytań o podanym ID na Twoim koncie.');
      }
      const submitted = await deckStore.submitToAdmin(deckId, userId);
      if (!submitted) {
        return errorResult('Nie udało się zgłosić bazy do admina.');
      }
      return textResult({
        ok: true,
        message: `Baza „${submitted.name}” została zgłoszona do administratora.`,
        submittedAt: submitted.submittedToAdminAt ?? null
      });
    }
  );

  return server;
}

export function createMcpRouter(options: McpRouterOptions): express.Router {
  const router = express.Router();
  const resolveUserId = options.resolveUserId ?? defaultResolveUserId;
  const authServerUrl = deriveClerkFrontendApiUrl(options.clerkPublishableKey);

  const setCorsHeaders = (res: express.Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version'
    );
    res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
  };

  const handleProtectedResourceMetadata = (req: express.Request, res: express.Response) => {
    setCorsHeaders(res);
    const origin = getPublicOrigin(req);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      resource: `${origin}/mcp`,
      authorization_servers: authServerUrl ? [authServerUrl] : [],
      scopes_supported: ['openid', 'profile', 'email'],
      bearer_methods_supported: ['header'],
      resource_name: 'Kto to wie — Własne bazy pytań (MCP)'
    });
  };

  router.options('/.well-known/oauth-protected-resource', (_req, res) => {
    setCorsHeaders(res);
    res.sendStatus(204);
  });
  router.options('/.well-known/oauth-protected-resource/mcp', (_req, res) => {
    setCorsHeaders(res);
    res.sendStatus(204);
  });
  router.get('/.well-known/oauth-protected-resource', handleProtectedResourceMetadata);
  router.get('/.well-known/oauth-protected-resource/mcp', handleProtectedResourceMetadata);

  router.options('/mcp', (_req, res) => {
    setCorsHeaders(res);
    res.sendStatus(204);
  });

  router.all('/mcp', async (req, res, next) => {
    const accept = (req.get('accept') ?? '').toLowerCase();
    const isBrowserNavigation =
      req.method === 'GET' &&
      !req.headers.authorization &&
      accept.includes('text/html');

    if (isBrowserNavigation) {
      next();
      return;
    }

    setCorsHeaders(res);
    const origin = getPublicOrigin(req);
    const userId = await resolveUserId(req);

    if (!userId) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="openid profile email"`
      );
      res.status(401).json({
        error: 'unauthorized',
        error_description: 'Wymagane logowanie OAuth 2.1, aby zarządzać pytaniami w Kto to wie.'
      });
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      res.status(405).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed. Use POST for stateless Streamable HTTP MCP requests.'
        },
        id: null
      });
      return;
    }

    const server = createUserMcpServer(options.deckStore, userId);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    res.on('close', () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[mcp] Request handling failed:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal MCP server error'
          },
          id: null
        });
      }
    }
  });

  return router;
}
