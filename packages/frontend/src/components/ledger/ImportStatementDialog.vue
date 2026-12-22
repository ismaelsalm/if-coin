<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  LoaderCircle,
  Upload,
} from 'lucide-vue-next';
import UiBadge from '@/components/ui/UiBadge.vue';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import type { ImportCommitResult, ImportPreviewRow } from '@/lib/api';
import { formatCents } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

interface Props {
  open: boolean;
}

const props = defineProps<Props>();
const emit = defineEmits<{ close: []; imported: [result: ImportCommitResult] }>();
const store = useFinanceStore();

const fileInput = ref<HTMLInputElement | null>(null);
const accountId = ref('');
const bankHint = ref('');
const selectedFile = ref<File | null>(null);
const rows = ref<ImportPreviewRow[]>([]);
const previewMeta = ref<{ adapterId?: string; filename?: string } | null>(null);
const parsing = ref(false);
const importing = ref(false);
const formError = ref<string | null>(null);

const currency = computed(() => store.activeWorkspace?.currency ?? 'BRL');
const duplicateCount = computed(() => rows.value.filter((row) => row.isDuplicate).length);
const selectedCount = computed(
  () => rows.value.filter((row) => row.selected && !row.isDuplicate).length
);
const selectedTotalCents = computed(() =>
  rows.value
    .filter((row) => row.selected && !row.isDuplicate)
    .reduce((sum, row) => sum + row.amountCents, 0)
);

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) resetForm();
  },
  { immediate: true }
);

watch(
  () => store.activeWorkspace?.id,
  () => {
    if (props.open) resetForm();
  }
);

function resetForm() {
  accountId.value = store.accounts[0]?.id ?? '';
  bankHint.value = '';
  selectedFile.value = null;
  rows.value = [];
  previewMeta.value = null;
  parsing.value = false;
  importing.value = false;
  formError.value = null;
  if (fileInput.value) fileInput.value.value = '';
  store.clearImportPreview();
}

function invalidatePreview() {
  rows.value = [];
  previewMeta.value = null;
  formError.value = null;
}

function formatDateBR(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

function formatSignedValue(cents: number): string {
  if (cents > 0) return `+${formatCents(cents, currency.value)}`;
  return formatCents(cents, currency.value);
}

function adapterLabel(adapterId?: string): string {
  if (adapterId === 'ofx') return 'OFX';
  if (adapterId === 'nubank-xlsx') return 'Planilha / CSV';
  if (adapterId === 'nubank-pdf') return 'PDF Nubank';
  if (adapterId === 'mercado-pago-pdf') return 'PDF Mercado Pago';
  if (adapterId === 'sicredi-pdf') return 'PDF Sicredi';
  return adapterId ?? '';
}

function chooseFile() {
  fileInput.value?.click();
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  selectedFile.value = input.files?.[0] ?? null;
  invalidatePreview();
  if (selectedFile.value && accountId.value) void analyze();
}

function onAccountChange() {
  invalidatePreview();
}

function onHintChange() {
  invalidatePreview();
}

async function analyze() {
  formError.value = null;
  if (!accountId.value) {
    formError.value = 'Selecione a conta que receberá o extrato.';
    return;
  }
  if (!selectedFile.value) {
    formError.value = 'Escolha um arquivo .ofx, .xlsx, .csv ou .pdf.';
    return;
  }
  parsing.value = true;
  try {
    const preview = await store.previewImport(
      selectedFile.value,
      accountId.value,
      bankHint.value || undefined
    );
    rows.value = preview.rows.map((row) => ({ ...row }));
    previewMeta.value = { adapterId: preview.adapterId, filename: preview.filename };
  } catch (err) {
    rows.value = [];
    previewMeta.value = null;
    formError.value = (err as Error).message;
  } finally {
    parsing.value = false;
  }
}

async function importSelected() {
  const chosen = rows.value.filter((row) => row.selected && !row.isDuplicate);
  if (!chosen.length) {
    formError.value = 'Selecione pelo menos um lançamento novo para importar.';
    return;
  }
  importing.value = true;
  formError.value = null;
  try {
    const result = await store.commitImport(
      accountId.value,
      chosen.map((row) => ({
        occurredDateISO: row.occurredDateISO,
        description: row.description,
        amountCents: row.amountCents,
        externalId: row.externalId,
        categoryId: row.categoryId || null,
      }))
    );
    emit('imported', result);
    emit('close');
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <UiDialog
    :open="props.open"
    title="Importar Extrato"
    description="Envie OFX, XLSX, CSV ou PDF. Nada é gravado antes da sua confirmação."
    content-class="max-w-6xl"
    @close="emit('close')"
  >
    <div class="flex flex-col gap-gutter-md">
      <div
        v-if="formError"
        role="alert"
        class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ formError }}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-gutter-md items-end">
        <div class="flex flex-col gap-gutter-xs">
          <label for="import-account" class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Conta de destino
          </label>
          <select
            id="import-account"
            v-model="accountId"
            :disabled="parsing || importing"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary disabled:opacity-60"
            @change="onAccountChange"
          >
            <option value="" disabled>Selecione uma conta</option>
            <option v-for="account in store.accounts" :key="account.id" :value="account.id">
              {{ account.name }}
            </option>
          </select>
        </div>

        <div class="flex flex-col gap-gutter-xs">
          <label for="import-bank-hint" class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            Banco / layout do PDF
          </label>
          <select
            id="import-bank-hint"
            v-model="bankHint"
            :disabled="parsing || importing"
            class="h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary disabled:opacity-60"
            @change="onHintChange"
          >
            <option value="">Detectar automaticamente</option>
            <option value="nubank">Nubank</option>
            <option value="mercado-pago">Mercado Pago</option>
            <option value="sicredi">Sicredi</option>
          </select>
        </div>

        <div class="flex flex-wrap items-center gap-gutter-sm">
          <input
            ref="fileInput"
            id="import-file"
            type="file"
            accept=".ofx,.xlsx,.csv,.pdf"
            class="sr-only"
            :disabled="parsing || importing"
            @change="onFileChange"
          />
          <UiButton variant="secondary" :disabled="parsing || importing" @click="chooseFile">
            <Upload class="w-3.5 h-3.5" />
            <span>Escolher arquivo</span>
          </UiButton>
          <UiButton
            variant="primary"
            :disabled="parsing || importing || !selectedFile || !accountId"
            @click="analyze"
          >
            <LoaderCircle v-if="parsing" class="w-3.5 h-3.5 animate-spin" />
            <span>{{ parsing ? 'Analisando…' : 'Analisar extrato' }}</span>
          </UiButton>
        </div>
      </div>

      <div
        v-if="selectedFile"
        class="flex flex-wrap items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
      >
        <FileText class="w-4 h-4 text-light-primary dark:text-dark-primary shrink-0" />
        <span class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
          {{ selectedFile.name }}
        </span>
        <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
          {{ Math.max(0.01, selectedFile.size / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) }} KB
        </span>
        <span class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Formatos aceitos: OFX, XLSX, CSV e PDF.
        </span>
      </div>

      <!-- Resultado da análise -->
      <div
        v-if="previewMeta"
        class="rounded border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden"
      >
        <div
          class="px-gutter-md py-gutter-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm"
        >
          <div class="flex flex-wrap items-center gap-gutter-sm">
            <CheckCircle2 class="w-4 h-4 text-light-primary dark:text-dark-primary" />
            <span class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              {{ rows.length }} lançamentos lidos
            </span>
            <UiBadge variant="numeric">{{ adapterLabel(previewMeta.adapterId) }}</UiBadge>
            <span class="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {{ previewMeta.filename }}
            </span>
          </div>
          <div class="flex items-center gap-gutter-sm">
            <UiBadge variant="success">{{ rows.length - duplicateCount }} novos</UiBadge>
            <UiBadge :variant="duplicateCount > 0 ? 'error' : 'numeric'">
              {{ duplicateCount }} duplicado{{ duplicateCount === 1 ? '' : 's' }}
            </UiBadge>
          </div>
        </div>

        <div class="max-h-[48vh] overflow-auto">
          <table class="w-full min-w-[900px] border-collapse text-left">
            <thead class="sticky top-0 z-10 bg-light-surface-container-low dark:bg-dark-surface-container-low">
              <tr class="border-b border-light-outline-variant dark:border-dark-outline-variant">
                <th scope="col" class="w-12 px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">
                  <span class="sr-only">Selecionar</span>
                </th>
                <th scope="col" class="w-28 px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">Data</th>
                <th scope="col" class="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">Descrição</th>
                <th scope="col" class="w-36 px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider text-right">Valor</th>
                <th scope="col" class="w-32 px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">Situação</th>
                <th scope="col" class="w-48 px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase tracking-wider">Categoria sugerida</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              <tr
                v-for="row in rows"
                :key="row.importHash + row.occurredDateISO + row.externalId"
                class="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                :class="row.isDuplicate ? 'opacity-65' : ''"
              >
                <td class="px-gutter-md py-gutter-sm">
                  <input
                    v-model="row.selected"
                    type="checkbox"
                    :disabled="row.isDuplicate || importing"
                    :aria-label="`Selecionar ${row.description}`"
                    class="w-4 h-4 accent-light-primary dark:accent-dark-primary"
                  />
                </td>
                <td class="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums whitespace-nowrap">
                  {{ formatDateBR(row.occurredDateISO) }}
                </td>
                <td class="px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  <div class="max-w-xl whitespace-normal break-words">{{ row.description }}</div>
                </td>
                <td
                  class="px-gutter-md py-gutter-sm font-mono text-label-md text-right tabular-nums whitespace-nowrap"
                  :class="
                    row.amountCents > 0
                      ? 'text-light-primary dark:text-dark-primary'
                      : 'text-light-error dark:text-dark-error'
                  "
                >
                  {{ formatSignedValue(row.amountCents) }}
                </td>
                <td class="px-gutter-md py-gutter-sm">
                  <UiBadge v-if="row.isDuplicate" variant="error" :title="row.duplicateReason ?? 'Já importado'">
                    <AlertTriangle class="w-3 h-3" />
                    DUPLICADO
                  </UiBadge>
                  <UiBadge v-else variant="success">NOVO</UiBadge>
                </td>
                <td class="px-gutter-md py-gutter-sm">
                  <select
                    v-model="row.categoryId"
                    :disabled="row.isDuplicate || importing"
                    :aria-label="`Categoria de ${row.description}`"
                    class="w-full h-8 px-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-sm focus:outline-none focus:border-light-primary dark:focus:border-dark-primary disabled:opacity-60"
                  >
                    <option :value="null">Sem categoria</option>
                    <option v-for="category in store.categories" :key="category.id" :value="category.id">
                      {{ category.name }}
                    </option>
                  </select>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div
        v-else-if="!parsing"
        class="rounded border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low px-gutter-lg py-8 flex flex-col items-center text-center gap-gutter-sm"
      >
        <Upload class="w-6 h-6 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
        <h3 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          Escolha um extrato para pré-visualizar
        </h3>
        <p class="max-w-xl font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Vamos ler as transações, marcar duplicatas já existentes e sugerir categorias usando suas
          regras e seu histórico. Você revisa tudo antes de importar.
        </p>
      </div>

      <div
        v-if="parsing"
        class="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low px-gutter-lg py-8 flex items-center justify-center gap-gutter-sm font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        <LoaderCircle class="w-4 h-4 animate-spin" />
        <span>Extraindo e analisando o extrato…</span>
      </div>

      <footer class="flex flex-wrap items-center justify-between gap-gutter-md pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant">
        <span class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
          <template v-if="rows.length > 0">
            {{ selectedCount }} selecionado{{ selectedCount === 1 ? '' : 's' }} • total
            {{ formatSignedValue(selectedTotalCents) }}
          </template>
          <template v-else>Nenhum lançamento selecionado</template>
        </span>
        <div class="flex items-center gap-gutter-sm">
          <UiButton variant="secondary" :disabled="importing" @click="emit('close')">Cancelar</UiButton>
          <UiButton
            variant="primary"
            :disabled="selectedCount === 0 || importing || parsing"
            @click="importSelected"
          >
            <LoaderCircle v-if="importing" class="w-3.5 h-3.5 animate-spin" />
            <span>{{ importing ? 'Importando…' : 'Importar Selecionados' }}</span>
          </UiButton>
        </div>
      </footer>
    </div>
  </UiDialog>
</template>
