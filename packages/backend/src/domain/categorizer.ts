export const NAIVE_BAYES_MIN_CONFIDENCE = 0.45;

export interface PayeeRule {
  id?: string;
  normalizedPattern: string;
  categoryId: string;
  displayPayee?: string | null;
  hitCount?: number | null;
}

export interface RuleSuggestion {
  categoryId: string;
  confidence: number;
  source: 'RULE';
  matchedPattern: string;
}

export interface CategorizedDescription {
  description: string;
  categoryId: string | null | undefined;
}

export interface NaiveBayesPrediction {
  categoryId: string;
  confidence: number;
}

export type CategorySuggestionSource = 'RULE' | 'ML_NAIVE_BAYES';

export interface CategorySuggestion {
  categoryId: string;
  categoryName: string;
  confidence: number;
  source: CategorySuggestionSource;
}

export interface CategoryCandidate {
  id: string;
  name: string;
}

interface ClassStatistics {
  documentCount: number;
  tokenCounts: Map<string, number>;
  totalTokens: number;
}

/**
 * Normalizes a bank/card description for stable rule and classifier input.
 * Lowercases, removes accents, installment/date markers, common card noise,
 * digits, punctuation, and redundant whitespace.
 */
export function normalizeMerchant(raw: string): string {
  if (typeof raw !== 'string') return '';

  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bparc(?:ela)?\.?\s*\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\bpix\s+enviado\b/g, ' ')
    .replace(/\bcompra\s+cartao\b/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeDescription(raw: string): string[] {
  const normalized = normalizeMerchant(raw);
  return normalized ? normalized.split(' ') : [];
}

/**
 * Finds the most frequently confirmed payee rule whose normalized pattern is
 * an exact match or a substring of the normalized description.
 */
export function matchRule(
  description: string,
  rules: readonly PayeeRule[]
): RuleSuggestion | null {
  const normalizedDescription = normalizeMerchant(description);
  if (!normalizedDescription) return null;

  const matches: {
    rule: PayeeRule;
    pattern: string;
    exact: boolean;
    hitCount: number;
  }[] = [];

  for (const rule of rules) {
    const pattern = normalizeMerchant(rule.normalizedPattern);
    if (!pattern) continue;

    const exact = normalizedDescription === pattern;
    if (!exact && !normalizedDescription.includes(pattern)) continue;

    const rawHits = rule.hitCount ?? 1;
    const hitCount = Number.isFinite(rawHits) ? Math.max(0, rawHits) : 1;
    matches.push({ rule, pattern, exact, hitCount });
  }

  if (matches.length === 0) return null;

  matches.sort((left, right) => {
    if (right.hitCount !== left.hitCount) return right.hitCount - left.hitCount;
    if (left.exact !== right.exact) return left.exact ? -1 : 1;
    if (right.pattern.length !== left.pattern.length) {
      return right.pattern.length - left.pattern.length;
    }
    return (left.rule.id ?? left.rule.categoryId).localeCompare(
      right.rule.id ?? right.rule.categoryId
    );
  });

  return {
    categoryId: matches[0].rule.categoryId,
    confidence: 1,
    source: 'RULE',
    matchedPattern: matches[0].pattern,
  };
}

/**
 * Multinomial Naive Bayes classifier with Laplace-smoothed token likelihoods.
 * It is trained solely on the categorized descriptions supplied to it.
 */
export class NaiveBayesClassifier {
  private readonly alpha: number;
  private readonly classes = new Map<string, ClassStatistics>();
  private readonly vocabulary = new Set<string>();
  private documentCount = 0;

  constructor(trainingEntries: readonly CategorizedDescription[] = [], alpha = 1) {
    if (!Number.isFinite(alpha) || alpha <= 0) {
      throw new RangeError('Laplace smoothing alpha must be a positive finite number');
    }
    this.alpha = alpha;
    this.train(trainingEntries);
  }

  train(trainingEntries: readonly CategorizedDescription[]): this {
    this.classes.clear();
    this.vocabulary.clear();
    this.documentCount = 0;

    for (const entry of trainingEntries) {
      if (!entry.categoryId) continue;
      const tokens = tokenizeDescription(entry.description);
      if (tokens.length === 0) continue;

      let stats = this.classes.get(entry.categoryId);
      if (!stats) {
        stats = { documentCount: 0, tokenCounts: new Map(), totalTokens: 0 };
        this.classes.set(entry.categoryId, stats);
      }

      stats.documentCount += 1;
      stats.totalTokens += tokens.length;
      this.documentCount += 1;

      for (const token of tokens) {
        stats.tokenCounts.set(token, (stats.tokenCounts.get(token) ?? 0) + 1);
        this.vocabulary.add(token);
      }
    }

    return this;
  }

  predict(
    description: string,
    confidenceThreshold = NAIVE_BAYES_MIN_CONFIDENCE
  ): NaiveBayesPrediction | null {
    if (this.classes.size === 0 || this.documentCount === 0) return null;
    if (
      !Number.isFinite(confidenceThreshold) ||
      confidenceThreshold < 0 ||
      confidenceThreshold > 1
    ) {
      throw new RangeError('Confidence threshold must be between 0 and 1');
    }

    const queryTokens = tokenizeDescription(description);
    const knownQueryTokens = queryTokens.filter((token) => this.vocabulary.has(token));
    if (knownQueryTokens.length === 0) return null;

    const vocabularySize = this.vocabulary.size;
    const scored = [...this.classes.entries()].map(([categoryId, stats]) => {
      let logScore = Math.log(stats.documentCount / this.documentCount);
      const denominator = stats.totalTokens + this.alpha * vocabularySize;

      for (const token of knownQueryTokens) {
        const count = stats.tokenCounts.get(token) ?? 0;
        logScore += Math.log((count + this.alpha) / denominator);
      }
      return { categoryId, logScore };
    });

    scored.sort((left, right) => right.logScore - left.logScore);
    if (scored.length > 1 && scored[1].logScore === scored[0].logScore) return null;

    const maxLogScore = scored[0].logScore;
    const likelihoodSum = scored.reduce(
      (sum, entry) => sum + Math.exp(entry.logScore - maxLogScore),
      0
    );
    const confidence = 1 / likelihoodSum;

    if (confidence < confidenceThreshold) return null;
    return { categoryId: scored[0].categoryId, confidence };
  }
}

/**
 * Runs the two-stage prediction policy: a confirmed payee rule first, then a
 * locally trained classifier. Returns a suggestion only for a known category.
 */
export function suggestCategoryFromHistory(
  description: string,
  categories: readonly CategoryCandidate[],
  rules: readonly PayeeRule[],
  trainingEntries: readonly CategorizedDescription[]
): CategorySuggestion | null {
  const ruleSuggestion = matchRule(description, rules);
  let categoryId: string | null = null;
  let confidence = 0;
  let source: CategorySuggestionSource | null = null;

  if (ruleSuggestion) {
    categoryId = ruleSuggestion.categoryId;
    confidence = ruleSuggestion.confidence;
    source = 'RULE';
  } else {
    const prediction = new NaiveBayesClassifier(trainingEntries).predict(description);
    if (prediction) {
      categoryId = prediction.categoryId;
      confidence = prediction.confidence;
      source = 'ML_NAIVE_BAYES';
    }
  }

  if (!categoryId || !source) return null;
  const category = categories.find((candidate) => candidate.id === categoryId);
  if (!category) return null;
  return { categoryId, categoryName: category.name, confidence, source };
}
