import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeInstallmentDates,
  splitInstallmentsCents,
} from '../src/domain/installments.js';
import {
  CliParseError,
  parseCliAmountToCents,
  parseCliCommand,
  type CliAccount,
  type CliCategory,
} from '../src/domain/cli-parser.js';
import {
  matchRule,
  NaiveBayesClassifier,
  normalizeMerchant,
  tokenizeDescription,
} from '../src/domain/categorizer.js';

describe('installment domain engine', () => {
  it('splits non-divisible totals with the penny remainder on early installments', () => {
    const parts = splitInstallmentsCents(10000, 3);
    assert.deepEqual(parts, [3334, 3333, 3333]);
    assert.equal(parts.reduce((sum, part) => sum + part, 0), 10000);

    const twoCentRemainder = splitInstallmentsCents(10001, 3);
    assert.deepEqual(twoCentRemainder, [3334, 3334, 3333]);
    assert.equal(twoCentRemainder.reduce((sum, part) => sum + part, 0), 10001);
  });

  it('handles negative, zero, and exactly divisible totals', () => {
    const negative = splitInstallmentsCents(-10000, 3);
    assert.deepEqual(negative, [-3334, -3333, -3333]);
    assert.equal(negative.reduce((sum, part) => sum + part, 0), -10000);

    assert.deepEqual(splitInstallmentsCents(0, 3), [0, 0, 0]);
    assert.deepEqual(splitInstallmentsCents(15000, 3), [5000, 5000, 5000]);
    assert.deepEqual(splitInstallmentsCents(1, 3), [1, 0, 0]);
    assert.deepEqual(splitInstallmentsCents(-1, 3), [-1, 0, 0]);
  });

  it('rejects invalid cent totals and installment counts', () => {
    assert.throws(() => splitInstallmentsCents(100.5, 3), /safe integer/);
    assert.throws(() => splitInstallmentsCents(Number.MAX_SAFE_INTEGER + 1, 3), /safe integer/);
    assert.throws(() => splitInstallmentsCents(10000, 0), /positive integer/);
    assert.throws(() => splitInstallmentsCents(10000, -2), /positive integer/);
    assert.throws(() => splitInstallmentsCents(10000, 2.5), /positive integer/);
  });

  it('uses the current closing month when buying on or before closing day', () => {
    assert.deepEqual(computeInstallmentDates('2026-01-10', 3, 25), [
      '2026-01-25',
      '2026-02-25',
      '2026-03-25',
    ]);
    assert.deepEqual(computeInstallmentDates('2026-01-25', 2, 25), [
      '2026-01-25',
      '2026-02-25',
    ]);
  });

  it('shifts the first installment to the next month when buying after closing day', () => {
    assert.deepEqual(computeInstallmentDates('2026-01-26', 3, 25), [
      '2026-02-25',
      '2026-03-25',
      '2026-04-25',
    ]);
    assert.deepEqual(computeInstallmentDates('2026-12-26', 2, 25), [
      '2027-01-25',
      '2027-02-25',
    ]);
  });

  it('clamps cycle days for short months and leap years', () => {
    assert.deepEqual(computeInstallmentDates('2025-12-15', 4, 31), [
      '2025-12-31',
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
    assert.deepEqual(computeInstallmentDates('2024-01-15', 2, 31), [
      '2024-01-31',
      '2024-02-29',
    ]);
  });

  it('falls back to the purchase day when no closing day is configured', () => {
    assert.deepEqual(computeInstallmentDates('2026-01-31', 3, null), [
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
    assert.deepEqual(computeInstallmentDates(new Date('2026-03-05T15:00:00Z'), 2), [
      '2026-03-05',
      '2026-04-05',
    ]);
  });

  it('rejects invalid dates, closing days, and installment counts', () => {
    assert.throws(() => computeInstallmentDates('2026-02-30', 2, 25), /real calendar date/);
    assert.throws(() => computeInstallmentDates('not-a-date', 2, 25), /YYYY-MM-DD/);
    assert.throws(() => computeInstallmentDates(new Date('invalid'), 2, 25), /invalid/);
    assert.throws(() => computeInstallmentDates('2026-01-10', 2, 0), /Closing day/);
    assert.throws(() => computeInstallmentDates('2026-01-10', 2, 32), /Closing day/);
    assert.throws(() => computeInstallmentDates('2026-01-10', 0, 25), /positive integer/);
  });
});

describe('CLI quick-entry parser', () => {
  const accounts: CliAccount[] = [
    { id: 'acc_cartao', name: 'Nubank Cartão Ultravioleta', institution: 'Nubank' },
    { id: 'acc_corrente', name: 'Nubank Corrente', institution: 'Nubank' },
    { id: 'acc_xp', name: 'XP Investimentos', institution: 'XP' },
  ];
  const categories: CliCategory[] = [
    { id: 'cat_alimentacao', name: 'Alimentação', kind: 'EXPENSE' },
    { id: 'cat_renda', name: 'Renda', kind: 'INCOME' },
  ];

  it('parses per-installment syntax: 100x3 Cooper @cartao #supermercado', () => {
    const parsed = parseCliCommand(
      '100x3 Cooper @cartao #supermercado',
      accounts,
      categories
    );

    assert.equal(parsed.kind, 'INSTALLMENT');
    assert.equal(parsed.type, 'EXPENSE');
    assert.equal(parsed.description, 'Cooper');
    assert.equal(parsed.installmentCount, 3);
    assert.equal(parsed.perInstallmentCents, -10000);
    assert.equal(parsed.totalCents, -30000);
    assert.deepEqual(parsed.installmentAmountsCents, [-10000, -10000, -10000]);
    assert.equal(parsed.amountCents, null);
    assert.equal(parsed.accountId, 'acc_cartao');
    assert.equal(parsed.accountName, 'Nubank Cartão Ultravioleta');
    assert.equal(parsed.accountAlias, 'cartao');
    assert.equal(parsed.categoryAlias, 'supermercado');
    // No seeded category is named "Supermercado"; the tag is preserved without guessing a category.
    assert.equal(parsed.categoryId, null);
    assert.equal(parsed.categoryName, null);
  });

  it('parses total-divided syntax: 300/3 Cooper @cartao', () => {
    const parsed = parseCliCommand('300/3 Cooper @cartao', accounts, categories);

    assert.equal(parsed.kind, 'INSTALLMENT');
    assert.equal(parsed.installmentCount, 3);
    assert.equal(parsed.totalCents, -30000);
    assert.equal(parsed.perInstallmentCents, -10000);
    assert.deepEqual(parsed.installmentAmountsCents, [-10000, -10000, -10000]);
    assert.equal(parsed.description, 'Cooper');
  });

  it('preserves the exact cent schedule for a non-divisible total command', () => {
    const parsed = parseCliCommand('100/3 Farmácia @cartao', accounts, categories);

    assert.equal(parsed.totalCents, -10000);
    assert.deepEqual(parsed.installmentAmountsCents, [-3334, -3333, -3333]);
    assert.equal(parsed.perInstallmentCents, -3334);
    assert.equal(
      parsed.installmentAmountsCents?.reduce((sum, amount) => sum + amount, 0),
      parsed.totalCents
    );
  });

  it('resolves accent-insensitive account and category aliases', () => {
    const parsed = parseCliCommand(
      '250,50 Almoço @cartão #alimentacao',
      accounts,
      categories
    );

    assert.equal(parsed.kind, 'SINGLE');
    assert.equal(parsed.type, 'EXPENSE');
    assert.equal(parsed.amountCents, -25050);
    assert.equal(parsed.accountId, 'acc_cartao');
    assert.equal(parsed.categoryId, 'cat_alimentacao');
    assert.equal(parsed.categoryName, 'Alimentação');
  });

  it('marks a leading plus as income and resolves the category by clean name', () => {
    const incomeAccounts: CliAccount[] = [
      { id: 'acc_nubank', name: 'Conta Nubank', institution: 'Nubank' },
    ];
    const parsed = parseCliCommand(
      '+5500 Salário @nubank #renda',
      incomeAccounts,
      categories
    );

    assert.equal(parsed.kind, 'SINGLE');
    assert.equal(parsed.type, 'INCOME');
    assert.equal(parsed.amountCents, 550000);
    assert.equal(parsed.accountId, 'acc_nubank');
    assert.equal(parsed.categoryId, 'cat_renda');
    assert.equal(parsed.installmentCount, 1);
    assert.equal(parsed.perInstallmentCents, null);
  });

  it('supports explicit minus, positive income installments, and 1x as a single entry', () => {
    const explicitMinus = parseCliCommand('-500 Mercado @cartao', accounts, categories);
    assert.equal(explicitMinus.amountCents, -50000);
    assert.equal(explicitMinus.type, 'EXPENSE');

    const incomeInstallments = parseCliCommand(
      '+100x3 Bônus @cartao #renda',
      accounts,
      categories
    );
    assert.equal(incomeInstallments.kind, 'INSTALLMENT');
    assert.equal(incomeInstallments.type, 'INCOME');
    assert.equal(incomeInstallments.perInstallmentCents, 10000);
    assert.equal(incomeInstallments.totalCents, 30000);

    const one = parseCliCommand('100x1 Mercado @cartao', accounts, categories);
    assert.equal(one.kind, 'SINGLE');
    assert.equal(one.amountCents, -10000);
    assert.equal(one.totalCents, null);
  });

  it('converts localized and plain decimal amounts with integer arithmetic', () => {
    assert.equal(parseCliAmountToCents('1.500,50'), 150050);
    assert.equal(parseCliAmountToCents('1500.50'), 150050);
    assert.equal(parseCliAmountToCents('1.500'), 150000);
    assert.equal(parseCliAmountToCents('1500'), 150000);
    assert.equal(parseCliAmountToCents('0,05'), 5);
    assert.equal(parseCliAmountToCents('1.000.000,01'), 100000001);
  });

  it('parses a transfer with source and destination accounts', () => {
    const parsed = parseCliCommand(
      '500 @corrente -> @xp Reserva de Emergência',
      accounts,
      categories
    );

    assert.equal(parsed.kind, 'TRANSFER');
    assert.equal(parsed.type, 'TRANSFER');
    assert.equal(parsed.amountCents, 50000);
    assert.equal(parsed.fromAccountId, 'acc_corrente');
    assert.equal(parsed.toAccountId, 'acc_xp');
    assert.equal(parsed.fromAccountAlias, 'corrente');
    assert.equal(parsed.toAccountAlias, 'xp');
    assert.equal(parsed.description, 'Reserva de Emergência');
    assert.equal(parsed.accountId, null);
    assert.equal(parsed.installmentAmountsCents, null);
  });

  it('accepts a Unicode arrow and supplies a default transfer description', () => {
    const parsed = parseCliCommand('125,75 @corrente→@xp', accounts, categories);
    assert.equal(parsed.kind, 'TRANSFER');
    assert.equal(parsed.amountCents, 12575);
    assert.equal(parsed.description, 'Transferência entre contas');
  });

  it('refuses ambiguous account aliases instead of silently picking one', () => {
    assert.throws(
      () => parseCliCommand('+5500 Salário @nubank #renda', accounts, categories),
      (error: unknown) =>
        error instanceof CliParseError &&
        /Ambiguous account alias/.test(error.message) &&
        /Nubank Cartão Ultravioleta/.test(error.message) &&
        /Nubank Corrente/.test(error.message)
    );
  });

  it('rejects unknown accounts and malformed account or category tags', () => {
    assert.throws(
      () => parseCliCommand('10 Café @inexistente', accounts, categories),
      /No account matches/
    );
    assert.throws(() => parseCliCommand('10 Café #alimentacao', accounts, categories), /account alias is required/);
    assert.throws(() => parseCliCommand('10 Café @cartao @xp', accounts, categories), /only one account alias/);
    assert.throws(() => parseCliCommand('10 Café @cartao #renda #lazer', accounts, categories), /only one category/);
    assert.throws(() => parseCliCommand('10 Café @cartao #', accounts, categories), /Category alias cannot be empty/);
    const overlappingCategories: CliCategory[] = [
      { id: 'cat_casa', name: 'Casa' },
      { id: 'cat_moveis', name: 'Casa / Móveis' },
    ];
    assert.throws(
      () => parseCliCommand('10 Sofá @cartao #ca', accounts, overlappingCategories),
      /Ambiguous category alias.*Casa/
    );
  });

  it('rejects missing descriptions, invalid amounts, and invalid installment counts', () => {
    assert.throws(() => parseCliCommand('', accounts, categories), /cannot be empty/);
    assert.throws(() => parseCliCommand('100 @cartao', accounts, categories), /description is required/);
    assert.throws(() => parseCliCommand('0 Café @cartao', accounts, categories), /greater than zero/);
    assert.throws(() => parseCliCommand('12,345 Café @cartao', accounts, categories), /Invalid amount/);
    assert.throws(() => parseCliCommand('abc Café @cartao', accounts, categories), /Invalid amount/);
    assert.throws(() => parseCliCommand('100x0 Café @cartao', accounts, categories), /Invalid installment count/);
    assert.throws(() => parseCliCommand('100/1.5 Café @cartao', accounts, categories), /Invalid amount expression/);
  });

  it('rejects malformed transfers', () => {
    assert.throws(
      () => parseCliCommand('500 -> @xp', accounts, categories),
      /one source and one destination account/
    );
    assert.throws(
      () => parseCliCommand('500 @corrente -> @corrente', accounts, categories),
      /must be different/
    );
    assert.throws(
      () => parseCliCommand('+500 @corrente -> @xp', accounts, categories),
      /plain amount only/
    );
    assert.throws(
      () => parseCliCommand('500x2 @corrente -> @xp', accounts, categories),
      /plain amount only/
    );
    assert.throws(
      () => parseCliCommand('500 @corrente -> @xp #renda', accounts, categories),
      /do not accept category tags/
    );
    assert.throws(
      () => parseCliCommand('500 @corrente -> @xp -> @cartao', accounts, categories),
      /only one transfer arrow/
    );
  });
});

describe('merchant categorizer', () => {
  it('normalizes accents, punctuation, card noise, installment markers, dates, and digits', () => {
    assert.equal(
      normalizeMerchant(
        '  PIX ENVIADO  PARC 02/10  COOPER  SUPERMERCADO  123  COMPRA CARTÃO  '
      ),
      'cooper supermercado'
    );
    assert.equal(normalizeMerchant('Pão de Açúcar — 12/03'), 'pao de acucar');
    assert.equal(normalizeMerchant('UBER *TRIP 123'), 'uber trip');
    assert.equal(normalizeMerchant('PARCELA 03/12  Loja   A'), 'loja a');
    assert.equal(normalizeMerchant('PIX ENVIADO'), '');
    assert.equal(normalizeMerchant('   ---  '), '');
    assert.deepEqual(tokenizeDescription('COOPER BLUMENAU'), ['cooper', 'blumenau']);
  });

  it('matches exact and substring payee rules, preferring the highest hit count', () => {
    const rules = [
      {
        id: 'rule_cooper',
        normalizedPattern: 'cooper supermercado',
        categoryId: 'cat_food',
        hitCount: 1,
      },
      {
        id: 'rule_generic',
        normalizedPattern: 'cooper',
        categoryId: 'cat_generic',
        hitCount: 4,
      },
    ];

    const suggestion = matchRule('PIX ENVIADO COOPER SUPERMERCADO 42', rules);
    assert.equal(suggestion?.categoryId, 'cat_generic');
    assert.equal(suggestion?.confidence, 1);
    assert.equal(suggestion?.source, 'RULE');
    assert.equal(suggestion?.matchedPattern, 'cooper');
  });

  it('breaks equal hit-count ties in favor of an exact rule', () => {
    const rules = [
      { normalizedPattern: 'uber', categoryId: 'cat_transport', hitCount: 2 },
      { normalizedPattern: 'uber trip', categoryId: 'cat_travel', hitCount: 2 },
    ];
    assert.equal(matchRule('UBER TRIP 123', rules)?.categoryId, 'cat_travel');
    assert.equal(matchRule('UBER CENTRO', rules)?.categoryId, 'cat_transport');
  });

  it('does not apply a rule to an unrelated merchant name', () => {
    const rules = [
      {
        normalizedPattern: 'cooper supermercado',
        categoryId: 'cat_food',
        hitCount: 10,
      },
    ];
    assert.equal(matchRule('COOPER BLUMENAU', rules), null);
    assert.equal(matchRule('', rules), null);
  });

  it('generalizes a single Cooper example to COOPER BLUMENAU using Naive Bayes', () => {
    const classifier = new NaiveBayesClassifier([
      { description: 'Cooper Supermercado', categoryId: 'cat_food' },
      { description: 'Restaurante Sabor', categoryId: 'cat_food' },
      { description: 'Uber Viagem', categoryId: 'cat_transport' },
      { description: 'Posto Gasolina', categoryId: 'cat_transport' },
      { description: 'PIX ENVIADO João Aluguel', categoryId: 'cat_housing' },
    ]);

    const prediction = classifier.predict('COOPER BLUMENAU');
    assert.equal(prediction?.categoryId, 'cat_food');
    assert.ok(prediction && prediction.confidence >= 0.45);
    assert.ok(prediction && prediction.confidence <= 1);
  });

  it('returns null for unseen tokens, empty training, or less than one valid class', () => {
    const classifier = new NaiveBayesClassifier([
      { description: 'Cooper Supermercado', categoryId: 'cat_food' },
    ]);
    assert.equal(classifier.predict('Totalmente Desconhecido'), null);
    assert.equal(classifier.predict(''), null);
    assert.equal(classifier.predict('PIX ENVIADO 123'), null);

    const empty = new NaiveBayesClassifier();
    assert.equal(empty.predict('Cooper'), null);
    assert.equal(
      new NaiveBayesClassifier([{ description: 'PIX ENVIADO', categoryId: 'cat_food' }]).predict(
        'PIX ENVIADO'
      ),
      null
    );
  });

  it('returns null below the confidence threshold and never predicts on tied scores', () => {
    const training = [
      ...Array.from({ length: 4 }, () => ({
        description: 'cooper mercado',
        categoryId: 'cat_food',
      })),
      ...Array.from({ length: 3 }, () => ({
        description: 'cooper onibus',
        categoryId: 'cat_transport',
      })),
      ...Array.from({ length: 3 }, () => ({
        description: 'cooper cinema',
        categoryId: 'cat_leisure',
      })),
    ];
    const classifier = new NaiveBayesClassifier(training);

    assert.equal(classifier.predict('cooper'), null);
    const relaxed = classifier.predict('cooper', 0.3);
    assert.equal(relaxed?.categoryId, 'cat_food');
    assert.ok(relaxed && relaxed.confidence >= 0.4 && relaxed.confidence < 0.45);

    const tied = new NaiveBayesClassifier([
      { description: 'cooper supermercado', categoryId: 'cat_food' },
      { description: 'cooper onibus', categoryId: 'cat_transport' },
    ]);
    assert.equal(tied.predict('cooper'), null);
  });

  it('can be retrained and applies Laplace smoothing to repeated tokens', () => {
    const classifier = new NaiveBayesClassifier();
    classifier.train([
      { description: 'cooper cooper cooper', categoryId: 'cat_food' },
      { description: 'oficina mecanica', categoryId: 'cat_car' },
      { description: 'unclassified entry', categoryId: null },
    ]);
    assert.equal(classifier.predict('cooper')?.categoryId, 'cat_food');

    classifier.train([{ description: 'oficina mecanica', categoryId: 'cat_car' }]);
    assert.equal(classifier.predict('cooper'), null);
    assert.equal(classifier.predict('oficina')?.categoryId, 'cat_car');
    assert.throws(() => classifier.predict('oficina', 1.5), /between 0 and 1/);
    assert.throws(() => new NaiveBayesClassifier([], 0), /positive finite/);
  });
});
