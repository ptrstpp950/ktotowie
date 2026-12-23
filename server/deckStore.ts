import crypto from 'node:crypto';
import type {
  CustomDeck,
  CustomDeckCategory,
  CustomDeckSummary
} from '../shared/types.js';
import type { StorageProvider } from './storage.js';

const DECKS_PREFIX = 'decks';
const SUBMISSIONS_PREFIX = 'deck-submissions';
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const DEFAULT_OWNER_ID = 'local';
const DEFAULT_EMOJI = '📚';

export interface CustomDeckQuestionInput {
  id?: string;
  question: string;
  options: string[];
  correctIndex: number;
}

export interface CustomDeckCategoryInput {
  id?: string;
  name: string;
  emoji?: string;
  questions: CustomDeckQuestionInput[];
}

export interface CustomDeckInput {
  name: string;
  description?: string;
  ownerId?: string;
  categories: CustomDeckCategoryInput[];
}

export interface DeckSubmissionRecord {
  deckId: string;
  deckName: string;
  ownerId: string;
  categoryCount: number;
  questionCount: number;
  submittedAt: number;
}

export class DeckValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeckValidationError';
  }
}

function generateId(prefix = ''): string {
  const random = crypto.randomBytes(6).toString('hex');
  return prefix ? `${prefix}-${random}` : random;
}

function normalizeId(raw: unknown, prefix: string, used: Set<string>): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed && SAFE_ID_PATTERN.test(trimmed) && !used.has(trimmed)) {
      used.add(trimmed);
      return trimmed;
    }
  }
  let generated = generateId(prefix);
  while (used.has(generated)) {
    generated = generateId(prefix);
  }
  used.add(generated);
  return generated;
}

function validateAndNormalizeInput(input: unknown): {
  name: string;
  description?: string;
  ownerId: string;
  categories: CustomDeckCategory[];
} {
  if (typeof input !== 'object' || input === null) {
    throw new DeckValidationError('Nieprawidłowe dane bazy pytań.');
  }

  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    throw new DeckValidationError('Nazwa bazy pytań nie może być pusta.');
  }

  const descriptionRaw = typeof raw.description === 'string' ? raw.description.trim() : '';
  const description = descriptionRaw ? descriptionRaw : undefined;

  const ownerRaw = typeof raw.ownerId === 'string' ? raw.ownerId.trim() : '';
  const ownerId = ownerRaw || DEFAULT_OWNER_ID;

  if (!Array.isArray(raw.categories) || raw.categories.length === 0) {
    throw new DeckValidationError('Baza pytań musi zawierać co najmniej 1 kategorię.');
  }

  const usedCategoryIds = new Set<string>();
  const usedQuestionIds = new Set<string>();
  const categories: CustomDeckCategory[] = [];

  for (let cIdx = 0; cIdx < raw.categories.length; cIdx++) {
    const rawCat = raw.categories[cIdx];
    if (typeof rawCat !== 'object' || rawCat === null) {
      throw new DeckValidationError(`Kategoria #${cIdx + 1} ma nieprawidłowy format.`);
    }

    const catObj = rawCat as Record<string, unknown>;
    const catName = typeof catObj.name === 'string' ? catObj.name.trim() : '';
    if (!catName) {
      throw new DeckValidationError(`Kategoria #${cIdx + 1} musi mieć nazwę.`);
    }

    const emojiRaw = typeof catObj.emoji === 'string' ? catObj.emoji.trim() : '';
    const emoji = emojiRaw || DEFAULT_EMOJI;

    if (!Array.isArray(catObj.questions) || catObj.questions.length === 0) {
      throw new DeckValidationError(`Kategoria „${catName}” musi zawierać co najmniej 1 pytanie.`);
    }

    const questions: CustomDeckCategory['questions'] = [];

    for (let qIdx = 0; qIdx < catObj.questions.length; qIdx++) {
      const rawQ = catObj.questions[qIdx];
      if (typeof rawQ !== 'object' || rawQ === null) {
        throw new DeckValidationError(
          `Pytanie #${qIdx + 1} w kategorii „${catName}” ma nieprawidłowy format.`
        );
      }

      const qObj = rawQ as Record<string, unknown>;
      const questionText = typeof qObj.question === 'string' ? qObj.question.trim() : '';
      if (!questionText) {
        throw new DeckValidationError(
          `Pytanie #${qIdx + 1} w kategorii „${catName}” nie może być puste.`
        );
      }

      if (!Array.isArray(qObj.options) || qObj.options.length !== 4) {
        throw new DeckValidationError(
          `Pytanie #${qIdx + 1} w kategorii „${catName}” musi mieć dokładnie 4 odpowiedzi.`
        );
      }

      const normalizedOptions: string[] = [];
      for (let oIdx = 0; oIdx < 4; oIdx++) {
        const opt = qObj.options[oIdx];
        const trimmedOpt = typeof opt === 'string' ? opt.trim() : '';
        if (!trimmedOpt) {
          throw new DeckValidationError(
            `Odpowiedź ${['A', 'B', 'C', 'D'][oIdx]} w pytaniu #${qIdx + 1} (kategoria „${catName}”) nie może być pusta.`
          );
        }
        normalizedOptions.push(trimmedOpt);
      }

      const correctIndex = qObj.correctIndex;
      if (
        typeof correctIndex !== 'number' ||
        !Number.isInteger(correctIndex) ||
        correctIndex < 0 ||
        correctIndex > 3
      ) {
        throw new DeckValidationError(
          `Pytanie #${qIdx + 1} w kategorii „${catName}” musi mieć poprawną odpowiedź w zakresie A–D (0–3).`
        );
      }

      questions.push({
        id: normalizeId(qObj.id, 'q', usedQuestionIds),
        question: questionText,
        options: normalizedOptions as [string, string, string, string],
        correctIndex: correctIndex as 0 | 1 | 2 | 3
      });
    }

    categories.push({
      id: normalizeId(catObj.id, 'cat', usedCategoryIds),
      name: catName,
      emoji,
      questions
    });
  }

  return {
    name,
    ...(description !== undefined ? { description } : {}),
    ownerId,
    categories
  };
}

function toSummary(deck: CustomDeck): CustomDeckSummary {
  const questionCount = deck.categories.reduce((sum, cat) => sum + cat.questions.length, 0);
  return {
    id: deck.id,
    name: deck.name,
    ...(deck.description ? { description: deck.description } : {}),
    ownerId: deck.ownerId,
    submittedToAdminAt: deck.submittedToAdminAt ?? null,
    categoryCount: deck.categories.length,
    questionCount,
    updatedAt: deck.updatedAt
  };
}

export class DeckStore {
  constructor(
    private readonly storage: StorageProvider,
    private readonly now: () => number = () => Date.now()
  ) {}

  private getDeckKey(id: string): string | null {
    const trimmed = id.trim();
    if (!SAFE_ID_PATTERN.test(trimmed)) return null;
    return `${DECKS_PREFIX}/${trimmed}.json`;
  }

  private getSubmissionKey(id: string): string | null {
    const trimmed = id.trim();
    if (!SAFE_ID_PATTERN.test(trimmed)) return null;
    return `${SUBMISSIONS_PREFIX}/${trimmed}.json`;
  }

  async list(): Promise<CustomDeckSummary[]> {
    const keys = await this.storage.listKeys(DECKS_PREFIX);
    const summaries: CustomDeckSummary[] = [];

    for (const key of keys) {
      if (!key.endsWith('.json')) continue;
      try {
        const deck = await this.storage.getJson<CustomDeck>(key);
        if (!deck || typeof deck.id !== 'string' || !Array.isArray(deck.categories)) {
          continue;
        }
        summaries.push(toSummary(deck));
      } catch (err) {
        console.error(`[deckStore] Skipping unreadable deck "${key}":`, err);
      }
    }

    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries;
  }

  async listByOwner(ownerId: string): Promise<CustomDeckSummary[]> {
    const all = await this.list();
    return all.filter((summary) => summary.ownerId === ownerId);
  }

  async get(id: string): Promise<CustomDeck | null> {
    const key = this.getDeckKey(id);
    if (!key) return null;
    return this.storage.getJson<CustomDeck>(key);
  }

  async create(input: CustomDeckInput): Promise<CustomDeck> {
    const normalized = validateAndNormalizeInput(input);
    const timestamp = this.now();
    const id = generateId();

    const deck: CustomDeck = {
      id,
      name: normalized.name,
      ...(normalized.description !== undefined ? { description: normalized.description } : {}),
      ownerId: normalized.ownerId,
      submittedToAdminAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      categories: normalized.categories
    };

    const key = this.getDeckKey(id)!;
    await this.storage.putJson(key, deck);
    return deck;
  }

  async update(id: string, input: CustomDeckInput): Promise<CustomDeck | null> {
    const key = this.getDeckKey(id);
    if (!key) return null;

    const existing = await this.storage.getJson<CustomDeck>(key);
    if (!existing) return null;

    const normalized = validateAndNormalizeInput(input);
    const ownerId = existing.ownerId || normalized.ownerId;

    const deck: CustomDeck = {
      id: existing.id,
      name: normalized.name,
      ...(normalized.description !== undefined ? { description: normalized.description } : {}),
      ownerId,
      submittedToAdminAt: existing.submittedToAdminAt ?? null,
      createdAt: existing.createdAt,
      updatedAt: this.now(),
      categories: normalized.categories
    };

    await this.storage.putJson(key, deck);
    return deck;
  }

  async submitToAdmin(id: string, ownerId: string): Promise<CustomDeck | null> {
    const key = this.getDeckKey(id);
    const submissionKey = this.getSubmissionKey(id);
    if (!key || !submissionKey) return null;

    const existing = await this.storage.getJson<CustomDeck>(key);
    if (!existing || existing.ownerId !== ownerId) return null;

    const submittedAt = this.now();
    const updatedDeck: CustomDeck = {
      ...existing,
      submittedToAdminAt: submittedAt
    };

    const questionCount = existing.categories.reduce((sum, cat) => sum + cat.questions.length, 0);
    const submissionRecord: DeckSubmissionRecord = {
      deckId: existing.id,
      deckName: existing.name,
      ownerId: existing.ownerId,
      categoryCount: existing.categories.length,
      questionCount,
      submittedAt
    };

    await this.storage.putJson(key, updatedDeck);
    await this.storage.putJson(submissionKey, submissionRecord);
    return updatedDeck;
  }

  async delete(id: string): Promise<boolean> {
    const key = this.getDeckKey(id);
    if (!key) return false;

    const existing = await this.storage.getJson<CustomDeck>(key);
    if (!existing) return false;

    await this.storage.delete(key);
    return true;
  }
}
