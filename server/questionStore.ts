import fs from 'node:fs';
import path from 'node:path';
import type { CustomDeck, QuestionItem } from '../shared/types.js';

export interface QuestionCategory {
  id: string;
  name: string;
  emoji: string;
  questions: QuestionItem[];
}

interface RawCategory {
  id: string;
  name: string;
  emoji: string;
  questions: {
    id: string;
    question: string;
    options: [string, string, string, string];
    correctIndex: 0 | 1 | 2 | 3;
  }[];
}

interface RawQuestionFile {
  categories: RawCategory[];
}

export class QuestionStore {
  private categories: QuestionCategory[];

  constructor(categories: QuestionCategory[]) {
    this.categories = categories;
  }

  static fromFile(filePath: string): QuestionStore {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as RawQuestionFile;
    const categories: QuestionCategory[] = parsed.categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      emoji: cat.emoji,
      questions: cat.questions.map((q) => ({
        ...q,
        category: cat.name
      }))
    }));
    return new QuestionStore(categories);
  }

  static fromCustomDeck(deck: CustomDeck): QuestionStore {
    const categories: QuestionCategory[] = deck.categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      emoji: cat.emoji || '📚',
      questions: cat.questions.map((q) => ({
        id: q.id,
        category: cat.name,
        question: q.question,
        options: [...q.options] as [string, string, string, string],
        correctIndex: q.correctIndex
      }))
    }));
    return new QuestionStore(categories);
  }

  static compose(baseStore: QuestionStore | null, decks: CustomDeck[]): QuestionStore {
    const categories: QuestionCategory[] = [];

    if (baseStore) {
      for (const cat of baseStore.getCategories()) {
        categories.push({
          id: cat.id,
          name: cat.name,
          emoji: cat.emoji,
          questions: cat.questions.map((q) => ({
            ...q,
            options: [...q.options] as [string, string, string, string]
          }))
        });
      }
    }

    for (const deck of decks) {
      for (const cat of deck.categories) {
        categories.push({
          id: `deck:${deck.id}:${cat.id}`,
          name: cat.name,
          emoji: cat.emoji || '📚',
          questions: cat.questions.map((q) => ({
            id: `deck:${deck.id}:${q.id}`,
            category: cat.name,
            question: q.question,
            options: [...q.options] as [string, string, string, string],
            correctIndex: q.correctIndex
          }))
        });
      }
    }

    return new QuestionStore(categories);
  }

  static loadDefault(): QuestionStore {
    const candidates = [
      path.resolve(process.cwd(), 'data/questions.pl.json'),
      path.resolve(process.cwd(), '../data/questions.pl.json')
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return QuestionStore.fromFile(candidate);
      }
    }
    throw new Error('Could not find data/questions.pl.json');
  }

  getCategories(): QuestionCategory[] {
    return this.categories;
  }

  pickVotingCategories(
    count = 3,
    excludeCategoryId?: string | null,
    allowedCategoryIds?: string[]
  ): QuestionCategory[] {
    const allowedSet = allowedCategoryIds && allowedCategoryIds.length > 0
      ? new Set(allowedCategoryIds)
      : null;
    const allowed = allowedSet
      ? this.categories.filter((c) => allowedSet.has(c.id))
      : this.categories;
    const base = allowed.length > 0 ? allowed : this.categories;

    const filtered = excludeCategoryId
      ? base.filter((c) => c.id !== excludeCategoryId)
      : base;
    const pool = filtered.length > 0 ? filtered : base;
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(count, shuffled.length));
  }

  pickQuestion(categoryId: string, usedQuestionIds: Set<string>): QuestionItem | null {
    const category = this.categories.find((c) => c.id === categoryId) ?? this.categories[0];
    if (!category) return null;

    const unused = category.questions.filter((q) => !usedQuestionIds.has(q.id));
    const pool = unused.length > 0 ? unused : category.questions;
    if (pool.length === 0) return null;

    const picked = pool[Math.floor(Math.random() * pool.length)];
    usedQuestionIds.add(picked.id);
    return picked;
  }
}
