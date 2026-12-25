export type GamePhase =
  | 'LOBBY'
  | 'VOTING'
  | 'POWERUP_SELECT'
  | 'QUESTION'
  | 'REVEAL'
  | 'LEADERBOARD'
  | 'PODIUM';

export type PowerUpType = 'freeze' | 'slime' | 'bomb';

export const MAX_PLAYERS = 10;
export const MAX_ROUNDS = 20;

export interface AvatarOption {
  id: string;
  emoji: string;
  label: string;
  color: string;
}

export const AVATARS: AvatarOption[] = [
  { id: 'wizard', emoji: '🧙', label: 'Mag', color: '#8b5cf6' },
  { id: 'astronaut', emoji: '🧑‍🚀', label: 'Astronauta', color: '#3b82f6' },
  { id: 'detective', emoji: '🕵️', label: 'Detektyw', color: '#f59e0b' },
  { id: 'ninja', emoji: '🥷', label: 'Ninja', color: '#ef4444' },
  { id: 'robot', emoji: '🤖', label: 'Robot', color: '#06b6d4' },
  { id: 'vampire', emoji: '🧛', label: 'Wampir', color: '#ec4899' },
  { id: 'alien', emoji: '👽', label: 'Kosmita', color: '#10b981' },
  { id: 'pirate', emoji: '🏴‍☠️', label: 'Pirat', color: '#f97316' }
];

export const POWERUP_INFO: Record<
  PowerUpType,
  { name: string; emoji: string; description: string; color: string }
> = {
  freeze: {
    name: 'Mróz',
    emoji: '❄️',
    description: 'Zamraża przyciski ofiary — musi rozbić lód!',
    color: '#38bdf8'
  },
  slime: {
    name: 'Szlam',
    emoji: '🟢',
    description: 'Zalewa odpowiedzi szlamem — trzeba go zetrzeć!',
    color: '#4ade80'
  },
  bomb: {
    name: 'Bomba',
    emoji: '💣',
    description: 'Podkłada 3 bomby do rozbrojenia przed odpowiedzią!',
    color: '#f87171'
  }
};

export interface QuestionItem {
  id: string;
  category: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
}

export interface CategoryOption {
  id: string;
  name: string;
  emoji: string;
  voteCount: number;
}

export interface PlayerPublic {
  id: string;
  name: string;
  avatarId: string;
  score: number;
  streak: number;
  connected: boolean;
  isHost: boolean;
  hasVoted: boolean;
  hasPickedPowerUp: boolean;
  hasAnswered: boolean;
  assignedPowerUp: PowerUpType | null;
  incomingPowerUps: { type: PowerUpType; fromPlayerId: string; fromName: string }[];
  lastRoundDelta: number;
  lastAnswerCorrect: boolean | null;
  lastAnswerIndex: number | null;
}

export interface PublicQuestion {
  id: string;
  category: string;
  question: string;
  options: [string, string, string, string];
  correctIndex?: number;
}

export interface CategorySummary {
  id: string;
  name: string;
  emoji: string;
}

export interface CustomDeckCategory {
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

export interface CustomDeck {
  id: string;
  name: string;
  description?: string;
  ownerId: string;
  submittedToAdminAt?: number | null;
  createdAt: number;
  updatedAt: number;
  categories: CustomDeckCategory[];
}

export interface CustomDeckSummary {
  id: string;
  name: string;
  description?: string;
  ownerId: string;
  submittedToAdminAt?: number | null;
  categoryCount: number;
  questionCount: number;
  updatedAt: number;
}

export interface RoomDeckRef {
  id: string;
  name: string;
  addedByPlayerId: string;
  addedByName: string;
}

export interface RoomStatePublic {
  code: string;
  phase: GamePhase;
  round: number;
  totalRounds: number;
  phaseEndsAt: number | null;
  phaseDurationMs: number;
  players: PlayerPublic[];
  availableCategories: CategorySummary[];
  enabledCategoryIds: string[];
  votingOptions: CategoryOption[];
  selectedCategory: string | null;
  currentQuestion: PublicQuestion | null;
  joinUrl: string;
  addedDecks: RoomDeckRef[];
  includeDefaultBank: boolean;
}

export interface JoinRoomPayload {
  roomCode: string;
  playerId: string;
  name: string;
  avatarId: string;
}

export interface JoinRoomAck {
  ok: boolean;
  error?: string;
  playerId?: string;
  state?: RoomStatePublic;
}

export interface CreateRoomAck {
  ok: boolean;
  state?: RoomStatePublic;
  error?: string;
}
