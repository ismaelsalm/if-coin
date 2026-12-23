<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Minus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-vue-next';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import type { ProjectionScenario, SaveProjectionScenarioPayload } from '@/lib/api';
import {
  DEFAULT_PROJECTION_HORIZON_MONTHS,
  MAX_PROJECTION_HORIZON_MONTHS,
  addMonths,
  simulateRunway,
  type MonthlyOverride,
  type ProjectionInput,
  type ProjectionMonthRow,
  type ProjectionResult,
} from '@/lib/projection';
import { centsToInputString, formatCents, parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();
const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');

function localMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthShort(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const label = new Intl.DateTimeFormat('pt-BR', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
  return label.replace('.', '').replace(/^./, (char) => char.toUpperCase());
}

function formatEditable(cents: number): string {
  return cents < 0 ? `-${centsToInputString(Math.abs(cents))}` : centsToInputString(cents);
}

function parsedOrZero(text: string): number {
  return parseCentsInput(text) ?? 0;
}

function formatCompactCents(cents: number): string {
  const symbol = currency.value === 'BRL' ? 'R$' : currency.value;
  const abs = Math.abs(cents) / 100;
  let amount: string;
  if (abs >= 1_000_000) {
    amount = `${(abs / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M`;
  } else if (abs >= 1_000) {
    amount = `${(abs / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
  } else {
    amount = abs.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  }
  return `${cents < 0 ? '-' : ''}${symbol} ${amount}`;
}

// ---------------------------------------------------------------------------
// Simulator state
// ---------------------------------------------------------------------------

const startMonth = ref<string>(localMonthKey());
const horizonMonths = ref<number | string>(DEFAULT_PROJECTION_HORIZON_MONTHS);
const effectiveHorizon = computed(() => {
  const parsed = Math.trunc(Number(horizonMonths.value));
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(MAX_PROJECTION_HORIZON_MONTHS, parsed);
});

function normalizeHorizon() {
  horizonMonths.value = effectiveHorizon.value;
}

const syncAccounts = ref(true);

const startingCashText = ref('0,00');
const monthlyEarningsText = ref('0,00');
const monthlySpendingText = ref('0,00');
const earningsDeltaText = ref('0,00');
const spendingDeltaText = ref('0,00');
const oneTimeShockText = ref('0,00');
const shockMonth = ref<string>(addMonths(localMonthKey(), 1));
const overrides = ref<Record<string, MonthlyOverride>>({});

const startingCashDisplay = computed(() =>
  syncAccounts.value
    ? centsToInputString(store.projectionContext.startingCashCents)
    : startingCashText.value
);
const monthlyEarningsDisplay = computed(() =>
  syncAccounts.value
    ? centsToInputString(store.projectionContext.recurringEarningsCents)
    : monthlyEarningsText.value
);
const monthlySpendingDisplay = computed(() =>
  syncAccounts.value
    ? centsToInputString(store.projectionContext.recurringSpendingCents)
    : monthlySpendingText.value
);

const startingCashCents = computed(() =>
  syncAccounts.value
    ? store.projectionContext.startingCashCents
    : parsedOrZero(startingCashText.value)
);
const monthlyEarningsCents = computed(() =>
  syncAccounts.value
    ? store.projectionContext.recurringEarningsCents
    : parsedOrZero(monthlyEarningsText.value)
);
const monthlySpendingCents = computed(() =>
  syncAccounts.value
    ? store.projectionContext.recurringSpendingCents
    : parsedOrZero(monthlySpendingText.value)
);

function onSyncToggle() {
  if (!syncAccounts.value) {
    // Sync just turned off: start the hypothetical scenario from the synced values.
    const context = store.projectionContext;
    startingCashText.value = centsToInputString(context.startingCashCents);
    monthlyEarningsText.value = centsToInputString(context.recurringEarningsCents);
    monthlySpendingText.value = centsToInputString(context.recurringSpendingCents);
  }
}

const shockMonthOptions = computed(() => {
  const options = Array.from({ length: effectiveHorizon.value }, (_, index) =>
    addMonths(startMonth.value, index)
  );
  if (shockMonth.value && !options.includes(shockMonth.value)) options.push(shockMonth.value);
  return options;
});

const projectionInput = computed<ProjectionInput>(() => ({
  startMonth: startMonth.value,
  horizonMonths: effectiveHorizon.value,
  startingCashCents: startingCashCents.value,
  monthlyEarningsCents: monthlyEarningsCents.value,
  monthlySpendingCents: monthlySpendingCents.value,
  earningsDeltaCents: parsedOrZero(earningsDeltaText.value),
  spendingDeltaCents: parsedOrZero(spendingDeltaText.value),
  oneTimeShockCents: parsedOrZero(oneTimeShockText.value),
  shockMonth: shockMonth.value || null,
  scheduledInstallmentsByMonth: syncAccounts.value
    ? store.projectionContext.scheduledInstallmentsByMonth
    : {},
  overrides: overrides.value,
}));

const result = computed<ProjectionResult>(() => simulateRunway(projectionInput.value));
const rows = computed(() => result.value.months);

const firstMonthLabel = computed(() => formatMonthShort(result.value.startMonth));
const lastMonthKey = computed(
  () => rows.value[rows.value.length - 1]?.monthKey ?? result.value.startMonth
);
const lastMonthLabel = computed(() => formatMonthShort(lastMonthKey.value));
const firstNetCents = computed(() => {
  const first = rows.value[0];
  return first ? first.endCents - first.startCents : 0;
});

const runwayLabel = computed(() => {
  const runway = result.value.runwayMonths;
  if (runway === null) return 'Autonomia: Sustentável (∞)';
  return `Autonomia: ${runway} ${runway === 1 ? 'Mês' : 'Meses'}`;
});

const zeroCrossingLabel = computed(() =>
  result.value.redMonthKey
    ? `Fica no Vermelho em: ${formatMonthShort(result.value.redMonthKey)}`
    : 'Fica no Vermelho em: — não cruza o zero'
);

const deltaBadge = computed(() => {
  const current = result.value;
  const baselineTitle = `Base: ${
    current.baselineRunwayMonths === null
      ? 'Sustentável (∞)'
      : `${current.baselineRunwayMonths} meses (${formatMonthShort(current.baselineRedMonthKey ?? '')})`
  }`;
  if (current.deltaMonthsVsBase !== null) {
    const delta = current.deltaMonthsVsBase;
    const abs = Math.abs(delta);
    const unit = abs === 1 ? 'mês' : 'meses';
    if (delta < 0) {
      return {
        text: `${delta} ${unit} vs Base`,
        title: baselineTitle,
        classes:
          'bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container',
        icon: TrendingDown,
      };
    }
    if (delta > 0) {
      return {
        text: `+${delta} ${unit} vs Base`,
        title: baselineTitle,
        classes:
          'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container',
        icon: TrendingUp,
      };
    }
    return {
      text: '0 meses vs Base',
      title: baselineTitle,
      classes:
        'bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface',
      icon: Minus,
    };
  }
  if (current.runwayMonths === null && current.baselineRunwayMonths === null) {
    return {
      text: 'Sustentável vs Base',
      title: baselineTitle,
      classes:
        'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container',
      icon: TrendingUp,
    };
  }
  if (current.runwayMonths === null) {
    return {
      text: `Sustentável vs Base (${current.baselineRunwayMonths} meses)`,
      title: baselineTitle,
      classes:
        'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container',
      icon: TrendingUp,
    };
  }
  if (current.baselineRunwayMonths === null) {
    return {
      text: 'Base: Sustentável (∞)',
      title: baselineTitle,
      classes:
        'bg-light-warning-container dark:bg-dark-warning-container text-light-on-warning-container dark:text-dark-on-warning-container',
      icon: TrendingDown,
    };
  }
  return {
    text: '—',
    title: baselineTitle,
    classes:
      'bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface',
    icon: Minus,
  };
});

function onStartingCashInput(event: Event) {
  startingCashText.value = (event.target as HTMLInputElement).value;
}
function onEarningsInput(event: Event) {
  monthlyEarningsText.value = (event.target as HTMLInputElement).value;
}
function onSpendingInput(event: Event) {
  monthlySpendingText.value = (event.target as HTMLInputElement).value;
}
function onStartMonthChange(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) startMonth.value = value;
}

// ---------------------------------------------------------------------------
// Chart geometry (pure inline SVG, zero chart dependencies)
// ---------------------------------------------------------------------------

interface ChartPoint {
  x: number;
  y: number;
  monthKey: string;
  endCents: number;
  index: number;
  isRed: boolean;
}

const chart = computed(() => {
  const simulated = result.value;
  const months = simulated.months;
  const width = 1000;
  const height = 240;
  const left = 64;
  const right = 24;
  const top = 20;
  const bottom = 36;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const values = months.map((month) => month.endCents);
  let dataMax = Math.max(0, ...values);
  let dataMin = Math.min(0, ...values);
  if (dataMax === dataMin) {
    dataMax = 1;
    dataMin = -1;
  }
  const pad = (dataMax - dataMin) * 0.08 || 1;
  const max = dataMax + pad;
  const min = dataMin - pad;

  const xAt = (index: number) =>
    months.length <= 1 ? left + plotWidth / 2 : left + (index / (months.length - 1)) * plotWidth;
  const yAt = (cents: number) => top + ((max - cents) / (max - min)) * plotHeight;

  const points: ChartPoint[] = months.map((month, index) => ({
    x: xAt(index),
    y: yAt(month.endCents),
    monthKey: month.monthKey,
    endCents: month.endCents,
    index,
    isRed: index === simulated.redMonthIndex,
  }));

  const zeroY = yAt(0);
  const linePoints = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const areaPoints = `${firstPoint.x.toFixed(1)},${zeroY.toFixed(1)} ${linePoints} ${lastPoint.x.toFixed(1)},${zeroY.toFixed(1)}`;

  const midValue = (max + min) / 2;
  const gridLines = [
    { value: max, y: yAt(max) },
    { value: midValue, y: yAt(midValue) },
  ].filter((line) => Math.abs(line.y - zeroY) > 14);

  const tickIndices = new Set<number>();
  if (months.length <= 6) {
    months.forEach((_, index) => tickIndices.add(index));
  } else {
    [0, 0.25, 0.5, 0.75, 1].forEach((fraction) =>
      tickIndices.add(Math.round(fraction * (months.length - 1)))
    );
  }
  if (simulated.redMonthIndex !== null) tickIndices.add(simulated.redMonthIndex);
  const xTicks = [...tickIndices]
    .sort((a, b) => a - b)
    .map((index) => ({
      index,
      x: xAt(index),
      label: formatMonthShort(months[index].monthKey),
      isRed: index === simulated.redMonthIndex,
      anchor: index === 0 ? 'start' : index === months.length - 1 ? 'end' : 'middle',
    }));

  const redPoint =
    simulated.redMonthIndex !== null ? points[simulated.redMonthIndex] : null;
  const showEndPoint = lastPoint.index > 0 && lastPoint.index !== simulated.redMonthIndex;
  const showFirstPoint = firstPoint.index !== simulated.redMonthIndex;

  return {
    width,
    height,
    left,
    right,
    top,
    bottom,
    plotWidth,
    plotHeight,
    points,
    linePoints,
    areaPoints,
    zeroY,
    gridLines,
    xTicks,
    firstPoint,
    lastPoint,
    redPoint,
    showFirstPoint,
    showEndPoint,
    endIsNegative: lastPoint.endCents < 0,
  };
});

// ---------------------------------------------------------------------------
// Inline editable month-by-month table
// ---------------------------------------------------------------------------

type EditableField =
  | 'startCents'
  | 'earningsCents'
  | 'plannedSpendCents'
  | 'installmentsCents'
  | 'simulationDeltaCents';

const editableColumns: { field: EditableField; header: string }[] = [
  { field: 'startCents', header: 'Saldo Inicial' },
  { field: 'earningsCents', header: '+Receitas' },
  { field: 'plannedSpendCents', header: '-Gasto Planejado' },
  { field: 'installmentsCents', header: '-Parcelas' },
  { field: 'simulationDeltaCents', header: '-Simulação' },
];

const fieldLabels: Record<EditableField, string> = {
  startCents: 'Saldo Inicial',
  earningsCents: 'Receitas',
  plannedSpendCents: 'Gasto Planejado',
  installmentsCents: 'Parcelas',
  simulationDeltaCents: 'Simulação',
};

const cellDrafts = ref<Record<string, string>>({});
const cellError = ref<string | null>(null);

function cellKey(monthKey: string, field: EditableField): string {
  return `${monthKey}:${field}`;
}

function cellDisplay(row: ProjectionMonthRow, field: EditableField): string {
  return cellDrafts.value[cellKey(row.monthKey, field)] ?? formatEditable(row[field]);
}

function cellToneClass(row: ProjectionMonthRow, field: EditableField): string {
  if (row.isRed) return 'text-light-on-error-container dark:text-dark-on-error-container';
  if (field === 'earningsCents') return 'text-light-primary dark:text-dark-primary';
  if (field === 'plannedSpendCents') return 'text-light-error dark:text-dark-error';
  if (field === 'installmentsCents') {
    return 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
  }
  if (field === 'simulationDeltaCents') {
    const value = row.simulationDeltaCents;
    if (value > 0) return 'text-light-error dark:text-dark-error';
    if (value < 0) return 'text-light-primary dark:text-dark-primary';
    return 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
  }
  return 'text-light-on-surface dark:text-dark-on-surface';
}

function onCellFocus(row: ProjectionMonthRow, field: EditableField, event: FocusEvent) {
  const key = cellKey(row.monthKey, field);
  cellDrafts.value = { ...cellDrafts.value, [key]: formatEditable(row[field]) };
  const target = event.target as HTMLInputElement;
  requestAnimationFrame(() => target.select());
}

function onCellInput(row: ProjectionMonthRow, field: EditableField, event: Event) {
  const key = cellKey(row.monthKey, field);
  cellDrafts.value = { ...cellDrafts.value, [key]: (event.target as HTMLInputElement).value };
}

function cancelCellEdit(row: ProjectionMonthRow, field: EditableField, event: KeyboardEvent) {
  const key = cellKey(row.monthKey, field);
  const next = { ...cellDrafts.value };
  delete next[key];
  cellDrafts.value = next;
  (event.target as HTMLInputElement).blur();
}

function blurInput(event: KeyboardEvent) {
  (event.target as HTMLInputElement).blur();
}

function setOverrideField(monthKey: string, field: EditableField, cents: number) {
  const existing = overrides.value[monthKey] ?? {};
  overrides.value = { ...overrides.value, [monthKey]: { ...existing, [field]: cents } };
}

function onCellBlur(row: ProjectionMonthRow, field: EditableField) {
  const key = cellKey(row.monthKey, field);
  const raw = cellDrafts.value[key];
  if (raw === undefined) return;
  const nextDrafts = { ...cellDrafts.value };
  delete nextDrafts[key];
  cellDrafts.value = nextDrafts;

  const parsed = parseCentsInput(raw);
  if (parsed === null) {
    if (raw.trim() !== '') {
      cellError.value = `Valor inválido em ${formatMonthShort(row.monthKey)} (${fieldLabels[field]}).`;
    }
    return;
  }
  const latestRow = result.value.months.find((month) => month.monthKey === row.monthKey) ?? row;
  if (parsed === latestRow[field]) return;
  cellError.value = null;
  setOverrideField(row.monthKey, field, parsed);
}

function clearMonthOverride(monthKey: string) {
  const nextOverrides = { ...overrides.value };
  delete nextOverrides[monthKey];
  overrides.value = nextOverrides;
  const nextDrafts: Record<string, string> = {};
  for (const [key, value] of Object.entries(cellDrafts.value)) {
    if (!key.startsWith(`${monthKey}:`)) nextDrafts[key] = value;
  }
  cellDrafts.value = nextDrafts;
}

function clearAllOverrides() {
  overrides.value = {};
  cellDrafts.value = {};
  cellError.value = null;
}

const overrideMonthCount = computed(() => Object.keys(overrides.value).length);

function hasOverride(monthKey: string): boolean {
  return Boolean(overrides.value[monthKey]);
}

// ---------------------------------------------------------------------------
// Scenario presets (save / load / update / delete)
// ---------------------------------------------------------------------------

const selectedScenarioId = ref('');
const projectionMessage = ref<string | null>(null);
const projectionError = ref<string | null>(null);
const scenarioDialogOpen = ref(false);
const scenarioName = ref('');
const scenarioFormError = ref<string | null>(null);
const savingScenario = ref(false);

function applyScenario(scenario: ProjectionScenario) {
  syncAccounts.value = scenario.syncAccounts;
  startingCashText.value = centsToInputString(scenario.startingCashCents);
  monthlyEarningsText.value = centsToInputString(scenario.monthlyEarningsCents);
  monthlySpendingText.value = centsToInputString(scenario.monthlySpendingCents);
  earningsDeltaText.value = formatEditable(scenario.earningsDeltaCents);
  spendingDeltaText.value = formatEditable(scenario.spendingDeltaCents);
  oneTimeShockText.value = centsToInputString(scenario.oneTimeShockCents);
  shockMonth.value = scenario.shockMonth ?? addMonths(startMonth.value, 1);
  overrides.value = JSON.parse(JSON.stringify(scenario.overrides ?? {})) as Record<
    string,
    MonthlyOverride
  >;
  cellDrafts.value = {};
  cellError.value = null;
}

function onSelectScenario() {
  const scenario = store.projectionScenarios.find(
    (candidate) => candidate.id === selectedScenarioId.value
  );
  if (!scenario) return;
  applyScenario(scenario);
  projectionError.value = null;
  projectionMessage.value = `Cenário "${scenario.name}" carregado.`;
}

function buildScenarioPayload(name: string): SaveProjectionScenarioPayload {
  return {
    name,
    syncAccounts: syncAccounts.value,
    startingCashCents: startingCashCents.value,
    monthlyEarningsCents: monthlyEarningsCents.value,
    monthlySpendingCents: monthlySpendingCents.value,
    earningsDeltaCents: parsedOrZero(earningsDeltaText.value),
    spendingDeltaCents: parsedOrZero(spendingDeltaText.value),
    oneTimeShockCents: parsedOrZero(oneTimeShockText.value),
    shockMonth: shockMonth.value || null,
    overrides: JSON.parse(JSON.stringify(overrides.value)) as Record<string, MonthlyOverride>,
  };
}

function openSaveScenarioDialog() {
  const selected = store.projectionScenarios.find(
    (candidate) => candidate.id === selectedScenarioId.value
  );
  scenarioName.value = selected?.name ?? '';
  scenarioFormError.value = null;
  scenarioDialogOpen.value = true;
}

async function handleSaveScenario() {
  scenarioFormError.value = null;
  const name = scenarioName.value.trim();
  if (!name) {
    scenarioFormError.value = 'Informe um nome para o cenário.';
    return;
  }
  const existingByName = store.projectionScenarios.find((candidate) => candidate.name === name);
  const targetId = existingByName ? existingByName.id : selectedScenarioId.value || null;
  savingScenario.value = true;
  try {
    const saved = await store.saveProjectionScenario(targetId, buildScenarioPayload(name));
    selectedScenarioId.value = saved.id;
    scenarioDialogOpen.value = false;
    projectionError.value = null;
    projectionMessage.value = `Cenário "${saved.name}" salvo.`;
  } catch (err) {
    scenarioFormError.value = (err as Error).message;
  } finally {
    savingScenario.value = false;
  }
}

async function handleDeleteScenario() {
  const scenario = store.projectionScenarios.find(
    (candidate) => candidate.id === selectedScenarioId.value
  );
  if (!scenario) return;
  if (!window.confirm(`Excluir o cenário "${scenario.name}"?`)) return;
  projectionMessage.value = null;
  projectionError.value = null;
  try {
    await store.deleteProjectionScenario(scenario.id);
    selectedScenarioId.value = '';
    projectionMessage.value = `Cenário "${scenario.name}" excluído.`;
  } catch (err) {
    projectionError.value = (err as Error).message;
  }
}

function resetSimulator() {
  const month = localMonthKey();
  startMonth.value = month;
  horizonMonths.value = DEFAULT_PROJECTION_HORIZON_MONTHS;
  syncAccounts.value = true;
  startingCashText.value = '0,00';
  monthlyEarningsText.value = '0,00';
  monthlySpendingText.value = '0,00';
  earningsDeltaText.value = '0,00';
  spendingDeltaText.value = '0,00';
  oneTimeShockText.value = '0,00';
  shockMonth.value = addMonths(month, 1);
  overrides.value = {};
  cellDrafts.value = {};
  cellError.value = null;
  selectedScenarioId.value = '';
  projectionMessage.value = null;
  projectionError.value = null;
}

watch(
  () => store.activeWorkspace?.id,
  () => resetSimulator()
);
</script>

<template>
  <div class="flex flex-col gap-gutter-lg">
    <!-- =====================================================================
         1. Scenario controls ("Simulador E Se...")
         ===================================================================== -->
    <section
      aria-labelledby="simulator-heading"
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-lg"
    >
      <header
        class="flex flex-wrap items-center justify-between gap-gutter-md pb-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant"
      >
        <div class="flex items-center gap-gutter-sm">
          <SlidersHorizontal class="w-4 h-4 text-light-primary dark:text-dark-primary" />
          <h2
            id="simulator-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Simulador de Cenários (E Se...)
          </h2>
        </div>

        <div class="flex flex-wrap items-center gap-gutter-sm">
          <label
            for="scenario-select"
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Cenários salvos
          </label>
          <select
            id="scenario-select"
            v-model="selectedScenarioId"
            aria-label="Selecionar cenário salvo"
            class="h-8 pl-gutter-md pr-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-label text-label-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
            @change="onSelectScenario"
          >
            <option value="">Cenário atual (não salvo)</option>
            <option
              v-for="scenario in store.projectionScenarios"
              :key="scenario.id"
              :value="scenario.id"
            >
              {{ scenario.name }}
            </option>
          </select>
          <UiButton size="sm" variant="secondary" @click="openSaveScenarioDialog">
            <Save class="w-3.5 h-3.5" />
            <span>Salvar</span>
          </UiButton>
          <UiButton
            size="sm"
            variant="destructive"
            :disabled="!selectedScenarioId"
            @click="handleDeleteScenario"
          >
            <Trash2 class="w-3.5 h-3.5" />
            <span>Excluir</span>
          </UiButton>
        </div>
      </header>

      <div
        v-if="projectionMessage"
        role="status"
        class="px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-body text-body-sm"
      >
        {{ projectionMessage }}
      </div>
      <div
        v-if="projectionError"
        role="alert"
        class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ projectionError }}
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-lg">
        <!-- Control 1: starting cash + sync toggle -->
        <div class="flex flex-col gap-gutter-xs">
          <div class="flex items-center justify-between gap-gutter-xs">
            <label
              for="sim-starting-cash"
              class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
            >
              Caixa Inicial
            </label>
            <label class="inline-flex items-center gap-1 cursor-pointer">
              <input
                v-model="syncAccounts"
                type="checkbox"
                aria-label="Sincronizar Contas"
                class="w-3.5 h-3.5 rounded-sm border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary focus:ring-light-primary dark:focus:ring-dark-primary"
                @change="onSyncToggle"
              />
              <span class="font-label text-label-sm text-light-primary dark:text-dark-primary">
                Sincronizar Contas
              </span>
            </label>
          </div>
          <input
            id="sim-starting-cash"
            type="text"
            inputmode="decimal"
            aria-label="Caixa inicial"
            :value="startingCashDisplay"
            :disabled="syncAccounts"
            :title="syncAccounts ? 'Valor sincronizado a partir das contas do espaço ativo' : 'Digite o caixa inicial hipotético'"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-md tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary disabled:opacity-70 disabled:cursor-not-allowed"
            @input="onStartingCashInput"
          />
        </div>

        <!-- Control 2: planned monthly earnings + delta -->
        <div class="flex flex-col gap-gutter-xs">
          <label
            for="sim-earnings"
            class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
          >
            Receita Mensal Planejada
          </label>
          <div class="grid grid-cols-2 gap-gutter-xs">
            <input
              id="sim-earnings"
              type="text"
              inputmode="decimal"
              aria-label="Receita mensal planejada"
              :value="monthlyEarningsDisplay"
              :disabled="syncAccounts"
              :title="syncAccounts ? 'Sincronizado com as recorrências de receita ativas' : 'Digite a receita mensal hipotética'"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-primary dark:text-dark-primary font-mono text-body-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary disabled:opacity-70 disabled:cursor-not-allowed"
              @input="onEarningsInput"
            />
            <input
              v-model="earningsDeltaText"
              type="text"
              inputmode="decimal"
              aria-label="Ajuste delta de receita"
              placeholder="Delta (+/-)"
              title="Ajuste mensal de receita em reais (use sinal negativo para reduzir)"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-body-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
            />
          </div>
        </div>

        <!-- Control 3: planned monthly spending + delta -->
        <div class="flex flex-col gap-gutter-xs">
          <label
            for="sim-spending"
            class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
          >
            Gasto Mensal Planejado
          </label>
          <div class="grid grid-cols-2 gap-gutter-xs">
            <input
              id="sim-spending"
              type="text"
              inputmode="decimal"
              aria-label="Gasto mensal planejado"
              :value="monthlySpendingDisplay"
              :disabled="syncAccounts"
              :title="syncAccounts ? 'Sincronizado com as recorrências de despesa ativas' : 'Digite o gasto mensal hipotético'"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary disabled:opacity-70 disabled:cursor-not-allowed"
              @input="onSpendingInput"
            />
            <input
              v-model="spendingDeltaText"
              type="text"
              inputmode="decimal"
              aria-label="Ajuste delta de gasto"
              placeholder="Delta (+/-)"
              title="Gasto extra recorrente por mês em reais (ex: 400,00)"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-body-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
            />
          </div>
        </div>

        <!-- Control 4: one-time shock + month -->
        <div class="flex flex-col gap-gutter-xs">
          <label
            for="sim-shock"
            class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
          >
            Despesa Pontual / Choque
          </label>
          <div class="grid grid-cols-2 gap-gutter-xs">
            <input
              id="sim-shock"
              v-model="oneTimeShockText"
              type="text"
              inputmode="decimal"
              aria-label="Valor da despesa pontual"
              placeholder="0,00"
              title="Valor de uma despesa única em reais (0 = sem choque)"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
            />
            <select
              v-model="shockMonth"
              aria-label="Mês da despesa pontual"
              class="h-9 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-body-sm focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus-visible:ring-1 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
            >
              <option v-for="month in shockMonthOptions" :key="month" :value="month">
                {{ formatMonthShort(month) }}
              </option>
            </select>
          </div>
        </div>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant"
      >
        <p class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <template v-if="syncAccounts">
            Caixa, receitas/despesas recorrentes e parcelas reais sincronizados com o espaço ativo.
          </template>
          <template v-else>
            Modo hipotético: caixa, receitas e gastos manuais; parcelas reais não são consideradas
            (somente ajustes manuais da tabela).
          </template>
        </p>
        <div class="flex flex-wrap items-center gap-gutter-md">
          <div class="flex items-center gap-gutter-xs">
            <label
              for="sim-start-month"
              class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Início
            </label>
            <input
              id="sim-start-month"
              type="month"
              :value="startMonth"
              aria-label="Mês inicial da projeção"
              class="h-8 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-mono text-mono-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
              @change="onStartMonthChange"
            />
          </div>
          <div class="flex items-center gap-gutter-xs">
            <label
              for="sim-horizon"
              class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Horizonte
            </label>
            <input
              id="sim-horizon"
              v-model.number="horizonMonths"
              type="number"
              min="1"
              :max="MAX_PROJECTION_HORIZON_MONTHS"
              step="1"
              aria-label="Horizonte em meses"
              class="w-16 h-8 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-right text-light-on-surface dark:text-dark-on-surface font-mono text-mono-sm tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary"
              @blur="normalizeHorizon"
            />
            <span class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              meses (máx. {{ MAX_PROJECTION_HORIZON_MONTHS }})
            </span>
          </div>
        </div>
      </div>
    </section>

    <!-- =====================================================================
         2. Runway KPI banner
         ===================================================================== -->
    <section
      aria-label="Resultado da Autonomia"
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container px-gutter-xl py-gutter-lg flex flex-wrap items-center justify-between gap-gutter-lg"
    >
      <div class="flex flex-wrap items-center gap-gutter-xl">
        <div class="flex flex-col gap-0.5">
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider"
          >
            Autonomia Projetada
          </span>
          <span
            data-testid="runway-kpi"
            class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface tabular-nums"
          >
            {{ runwayLabel }}
          </span>
        </div>

        <div
          class="h-8 w-px bg-light-outline-variant dark:bg-dark-outline-variant hidden sm:block"
          aria-hidden="true"
        />

        <div class="flex flex-col gap-0.5">
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider"
          >
            Cruzamento do Zero
          </span>
          <span
            data-testid="zero-crossing-kpi"
            class="font-headline text-headline-md tabular-nums"
            :class="
              result.redMonthKey
                ? 'text-light-error dark:text-dark-error'
                : 'text-light-on-surface dark:text-dark-on-surface'
            "
          >
            {{ zeroCrossingLabel }}
          </span>
        </div>
      </div>

      <span
        role="status"
        data-testid="delta-badge"
        :title="deltaBadge.title"
        class="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-sm font-mono text-label-md tabular-nums"
        :class="deltaBadge.classes"
      >
        <component :is="deltaBadge.icon" class="w-4 h-4" />
        <span>{{ deltaBadge.text }}</span>
      </span>
    </section>

    <!-- =====================================================================
         3. Minimalist inline SVG balance chart
         ===================================================================== -->
    <section
      aria-labelledby="chart-heading"
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-lg flex flex-col gap-gutter-md"
    >
      <header class="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2
            id="chart-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Trajetória de Saldo ({{ firstMonthLabel }} – {{ lastMonthLabel }})
          </h2>
          <p
            class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Fluxo líquido inicial de {{ formatCents(firstNetCents, currency) }}/mês com linha limite
            vermelha em R$ 0,00
          </p>
        </div>
        <div class="flex items-center gap-gutter-lg">
          <span
            class="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-light-primary dark:text-dark-primary"
          >
            <span class="w-2.5 h-0.5 bg-light-primary dark:bg-dark-primary inline-block" aria-hidden="true" />
            <span>Saldo Projetado</span>
          </span>
          <span
            class="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-light-error dark:text-dark-error"
          >
            <span class="w-2.5 h-0.5 bg-light-error dark:bg-dark-error inline-block" aria-hidden="true" />
            <span>Limite R$ 0</span>
          </span>
        </div>
      </header>

      <div class="w-full overflow-x-auto">
        <svg
          :viewBox="`0 0 ${chart.width} ${chart.height}`"
          class="w-full min-w-[640px] h-56 overflow-visible text-light-primary dark:text-dark-primary"
          role="img"
          :aria-label="`Projeção de saldo de ${formatCents(chart.firstPoint.endCents, currency)} em ${firstMonthLabel} até ${formatCents(chart.lastPoint.endCents, currency)} em ${lastMonthLabel}`"
        >
          <defs>
            <linearGradient id="projAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="currentColor" stop-opacity="0.22" />
              <stop offset="85%" stop-color="currentColor" stop-opacity="0.02" />
              <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
            </linearGradient>
          </defs>

          <!-- horizontal guide lines -->
          <line
            v-for="(line, lineIndex) in chart.gridLines"
            :key="`grid-${lineIndex}`"
            :x1="chart.left"
            :x2="chart.width - chart.right"
            :y1="line.y"
            :y2="line.y"
            stroke="currentColor"
            stroke-width="1"
            stroke-dasharray="3 3"
            class="text-light-outline-variant dark:text-dark-outline-variant"
          />

          <!-- R$ 0 threshold line -->
          <line
            :x1="chart.left"
            :x2="chart.width - chart.right"
            :y1="chart.zeroY"
            :y2="chart.zeroY"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-dasharray="6 4"
            class="text-light-error dark:text-dark-error"
          />

          <!-- y-axis labels -->
          <text
            v-for="(line, lineIndex) in chart.gridLines"
            :key="`ylabel-${lineIndex}`"
            :x="chart.left - 10"
            :y="line.y + 4"
            text-anchor="end"
            fill="currentColor"
            class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ formatCompactCents(line.value) }}
          </text>
          <text
            :x="chart.left - 10"
            :y="chart.zeroY + 4"
            text-anchor="end"
            fill="currentColor"
            class="font-mono text-mono-sm text-light-error dark:text-dark-error"
          >
            {{ currency === 'BRL' ? 'R$ 0' : `${currency} 0` }}
          </text>

          <!-- area + trajectory -->
          <polygon
            :points="chart.areaPoints"
            fill="url(#projAreaGrad)"
            class="text-light-primary dark:text-dark-primary"
          />
          <polyline
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linejoin="round"
            stroke-linecap="round"
            :points="chart.linePoints"
            class="text-light-primary dark:text-dark-primary"
          />

          <!-- markers -->
          <circle
            v-if="chart.showFirstPoint"
            :cx="chart.firstPoint.x"
            :cy="chart.firstPoint.y"
            r="3.5"
            fill="currentColor"
            class="text-light-primary dark:text-dark-primary"
          >
            <title>{{ formatMonthShort(chart.firstPoint.monthKey) }}: {{ formatCents(chart.firstPoint.endCents, currency) }}</title>
          </circle>
          <circle
            v-if="chart.showEndPoint"
            :cx="chart.lastPoint.x"
            :cy="chart.lastPoint.y"
            r="4"
            fill="currentColor"
            :class="
              chart.endIsNegative
                ? 'text-light-error dark:text-dark-error'
                : 'text-light-primary dark:text-dark-primary'
            "
          >
            <title>{{ formatMonthShort(chart.lastPoint.monthKey) }}: {{ formatCents(chart.lastPoint.endCents, currency) }}</title>
          </circle>
          <circle
            v-if="chart.redPoint"
            :cx="chart.redPoint.x"
            :cy="chart.redPoint.y"
            r="4.5"
            fill="currentColor"
            class="text-light-error dark:text-dark-error"
          >
            <title>
              {{ formatMonthShort(chart.redPoint.monthKey) }} (VERMELHO):
              {{ formatCents(chart.redPoint.endCents, currency) }}
            </title>
          </circle>

          <!-- x-axis labels -->
          <text
            v-for="tick in chart.xTicks"
            :key="`xtick-${tick.index}`"
            :x="tick.x"
            :y="chart.height - 12"
            :text-anchor="tick.anchor"
            fill="currentColor"
            class="font-mono text-mono-sm"
            :class="
              tick.isRed
                ? 'text-light-error dark:text-dark-error'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
            "
          >
            {{ tick.label }}
          </text>
        </svg>
      </div>
    </section>

    <!-- =====================================================================
         4. Inline-editable month-by-month report table
         ===================================================================== -->
    <section
      aria-labelledby="report-table-heading"
      class="rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container overflow-hidden flex flex-col"
    >
      <header
        class="px-gutter-lg py-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <div>
          <h2
            id="report-table-heading"
            class="font-body text-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            Relatório de Projeção Mês a Mês
          </h2>
          <p
            class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Clique em qualquer célula para editar os valores mensais diretamente — os saldos
            seguintes são recalculados na hora.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-gutter-sm">
          <span
            v-if="overrideMonthCount > 0"
            class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
          >
            {{ overrideMonthCount }} mês(es) com ajuste
          </span>
          <UiButton
            v-if="overrideMonthCount > 0"
            size="sm"
            variant="secondary"
            @click="clearAllOverrides"
          >
            <RotateCcw class="w-3.5 h-3.5" />
            <span>Limpar ajustes mensais</span>
          </UiButton>
          <span
            class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Edição inline
          </span>
        </div>
      </header>

      <div
        v-if="cellError"
        role="alert"
        class="mx-gutter-lg mt-gutter-md px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ cellError }}
      </div>

      <div class="overflow-auto max-h-[32rem]">
        <table class="w-full border-collapse text-left">
          <thead class="sticky top-0 z-10">
            <tr
              class="border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
            >
              <th
                scope="col"
                class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider whitespace-nowrap"
              >
                Mês
              </th>
              <th
                v-for="column in editableColumns"
                :key="column.field"
                scope="col"
                class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider text-right whitespace-nowrap"
              >
                {{ column.header }}
              </th>
              <th
                scope="col"
                class="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider text-right whitespace-nowrap"
              >
                Saldo Final
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            <tr
              v-for="row in rows"
              :key="row.monthKey"
              :data-red-row="row.isRed ? 'true' : undefined"
              :class="
                row.isRed
                  ? 'bg-light-error-container dark:bg-dark-error-container'
                  : 'hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low'
              "
            >
              <td
                class="px-gutter-md py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm whitespace-nowrap"
                :class="
                  row.isRed
                    ? 'text-light-on-error-container dark:text-dark-on-error-container'
                    : 'text-light-on-surface dark:text-dark-on-surface'
                "
              >
                <div class="flex items-center gap-gutter-sm">
                  <span>{{ formatMonthShort(row.monthKey) }}</span>
                  <span
                    v-if="row.isRed"
                    class="inline-flex items-center px-gutter-xs py-0.5 rounded-sm bg-light-error dark:bg-dark-error text-light-on-error dark:text-dark-on-error font-mono text-mono-sm"
                  >
                    VERMELHO
                  </span>
                  <button
                    v-if="hasOverride(row.monthKey)"
                    type="button"
                    class="inline-flex items-center gap-0.5 px-gutter-xs py-0.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface font-label text-label-sm"
                    :title="`Remover ajustes manuais de ${formatMonthShort(row.monthKey)}`"
                    @click="clearMonthOverride(row.monthKey)"
                  >
                    <RotateCcw class="w-3 h-3" />
                    <span>limpar</span>
                  </button>
                </div>
              </td>

              <td
                v-for="column in editableColumns"
                :key="column.field"
                class="px-1 py-1 border-r border-light-outline-variant dark:border-dark-outline-variant text-right"
                :class="hasOverride(row.monthKey) ? 'bg-light-warning-container/30 dark:bg-dark-warning-container/20' : ''"
              >
                <input
                  :value="cellDisplay(row, column.field)"
                  type="text"
                  inputmode="decimal"
                  :aria-label="`${column.header} de ${formatMonthShort(row.monthKey)}`"
                  :data-cell="`${row.monthKey}:${column.field}`"
                  class="w-full min-w-[6.5rem] h-8 px-2 rounded bg-transparent text-right font-mono text-body-sm tabular-nums focus:outline-none focus:bg-light-surface-container-high dark:focus:bg-dark-surface-container-high focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary"
                  :class="cellToneClass(row, column.field)"
                  @focus="onCellFocus(row, column.field, $event)"
                  @input="onCellInput(row, column.field, $event)"
                  @blur="onCellBlur(row, column.field)"
                  @keydown.enter="blurInput"
                  @keydown.esc="cancelCellEdit(row, column.field, $event)"
                />
              </td>

              <td
                class="px-gutter-md py-gutter-sm font-mono text-label-md text-right tabular-nums whitespace-nowrap"
                :class="
                  row.isRed
                    ? 'text-light-on-error-container dark:text-dark-on-error-container'
                    : row.endCents < 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-primary dark:text-dark-primary'
                "
              >
                {{ formatCents(row.endCents, currency) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- =====================================================================
         Save scenario dialog
         ===================================================================== -->
    <UiDialog
      :open="scenarioDialogOpen"
      title="Salvar Cenário"
      description="Salve os controles, o choque e os ajustes mensais desta simulação neste espaço."
      @close="scenarioDialogOpen = false"
    >
      <form class="flex flex-col gap-gutter-md" @submit.prevent="handleSaveScenario">
        <div
          v-if="scenarioFormError"
          role="alert"
          class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
        >
          {{ scenarioFormError }}
        </div>

        <div class="flex flex-col gap-gutter-xs">
          <label for="scenario-name" class="font-label text-label-md">Nome do cenário</label>
          <input
            id="scenario-name"
            v-model="scenarioName"
            type="text"
            maxlength="100"
            placeholder="Ex: Gasto +400/mês, Comprar Carro"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface font-body text-body-md"
          />
          <span class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Se já existir um cenário com este nome, ele será atualizado.
          </span>
        </div>

        <footer class="flex justify-end gap-gutter-sm pt-gutter-sm">
          <UiButton variant="secondary" @click="scenarioDialogOpen = false">Cancelar</UiButton>
          <UiButton variant="primary" type="submit" :disabled="savingScenario">
            {{ savingScenario ? 'Salvando...' : 'Salvar Cenário' }}
          </UiButton>
        </footer>
      </form>
    </UiDialog>
  </div>
</template>
