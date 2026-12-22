<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ArrowRightLeft, CalendarDays, Paperclip, Repeat2, WalletCards } from 'lucide-vue-next';
import UiButton from '@/components/ui/UiButton.vue';
import UiDialog from '@/components/ui/UiDialog.vue';
import type { LedgerEditableStatus } from '@/lib/api';
import { parseCentsInput } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

type EntryMode = 'single' | 'installment' | 'transfer';

interface Props {
  open: boolean;
}

const props = defineProps<Props>();
const emit = defineEmits<{ close: []; saved: [] }>();
const store = useFinanceStore();

const mode = ref<EntryMode>('single');
const submitting = ref(false);
const formError = ref<string | null>(null);
const form = reactive({
  accountId: '',
  fromAccountId: '',
  toAccountId: '',
  description: '',
  categoryId: '',
  amountText: '',
  occurredAt: '',
  status: 'CLEARED' as LedgerEditableStatus,
  installmentCount: 2,
  attachmentRef: '',
});

const modes: { value: EntryMode; label: string; icon: typeof WalletCards }[] = [
  { value: 'single', label: 'Único', icon: WalletCards },
  { value: 'installment', label: 'Parcelado', icon: Repeat2 },
  { value: 'transfer', label: 'Transferência', icon: ArrowRightLeft },
];

const controlClass =
  'w-full h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-body text-body-md focus:outline-none focus:border-light-primary dark:focus:border-dark-primary disabled:opacity-60';
const monoControlClass =
  'w-full h-9 px-gutter-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-mono text-body-md tabular-nums focus:outline-none focus:border-light-primary dark:focus:border-dark-primary disabled:opacity-60';
const labelClass =
  'font-label text-label-md text-light-on-surface dark:text-dark-on-surface';
const hintClass =
  'font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const amountLabel = computed(() => {
  if (mode.value === 'installment') return 'Valor total da compra';
  if (mode.value === 'transfer') return 'Valor transferido';
  return 'Valor';
});

const amountPlaceholder = computed(() => {
  if (mode.value === 'transfer') return '500,00';
  if (mode.value === 'installment') return '-1500,00 (total)';
  return '-150,00 ou +5500,00';
});

function localDateISO(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function resetForm() {
  formError.value = null;
  mode.value = 'single';
  form.accountId = store.accounts[0]?.id ?? '';
  form.fromAccountId = store.accounts[0]?.id ?? '';
  form.toAccountId = store.accounts.find((account) => account.id !== form.fromAccountId)?.id ?? '';
  form.description = '';
  form.categoryId = '';
  form.amountText = '';
  form.occurredAt = localDateISO();
  form.status = 'CLEARED';
  form.installmentCount = 2;
  form.attachmentRef = '';
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) resetForm();
  },
  { immediate: true }
);

watch(
  () => mode.value,
  () => {
    formError.value = null;
  }
);

function validateCommonFields(): string | null {
  if (!form.occurredAt || !/^\d{4}-\d{2}-\d{2}$/.test(form.occurredAt)) {
    return 'Informe uma data válida.';
  }
  const cents = parseCentsInput(form.amountText);
  if (cents === null) return 'Informe um valor válido (ex: -150,00 ou 5500,00).';
  if (cents === 0) return 'O valor não pode ser zero.';
  if (mode.value !== 'transfer' && !form.description.trim()) {
    return 'Informe uma descrição ou observação para o lançamento.';
  }
  if (mode.value === 'installment') {
    if (!Number.isInteger(form.installmentCount) || form.installmentCount < 2) {
      return 'O parcelamento precisa ter pelo menos 2 parcelas.';
    }
  }
  if (mode.value !== 'transfer') {
    if (!form.accountId) return 'Selecione uma conta.';
    if (!store.accounts.some((account) => account.id === form.accountId)) {
      return 'Selecione uma conta válida do espaço ativo.';
    }
    if (form.categoryId && !store.categories.some((category) => category.id === form.categoryId)) {
      return 'Selecione uma categoria válida do espaço ativo.';
    }
  } else {
    if (!form.fromAccountId || !form.toAccountId) return 'Selecione as contas de origem e destino.';
    if (form.fromAccountId === form.toAccountId) return 'As contas da transferência precisam ser diferentes.';
    if (cents < 0) return 'Use um valor positivo para transferências.';
  }
  return null;
}

async function handleSubmit() {
  formError.value = validateCommonFields();
  if (formError.value) return;

  const cents = parseCentsInput(form.amountText)!;
  const description = form.description.trim();
  submitting.value = true;
  try {
    if (mode.value === 'transfer') {
      await store.createTransfer({
        fromAccountId: form.fromAccountId,
        toAccountId: form.toAccountId,
        amountCents: cents,
        description: description || undefined,
        occurredAt: form.occurredAt,
        status: form.status,
      });
    } else {
      await store.createLedgerEntry({
        accountId: form.accountId,
        amountCents: cents,
        description,
        categoryId: form.categoryId || null,
        occurredAt: form.occurredAt,
        status: form.status,
        attachmentRef: form.attachmentRef.trim() || null,
        installmentCount: mode.value === 'installment' ? form.installmentCount : 1,
      });
    }
    emit('saved');
    emit('close');
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <UiDialog
    :open="props.open"
    title="Avançado / Parcelamento"
    description="Registre um lançamento único, uma compra parcelada ou transfira saldo entre contas."
    @close="emit('close')"
  >
    <div class="flex flex-col gap-gutter-md">
      <div
        role="tablist"
        aria-label="Tipo de lançamento"
        class="grid grid-cols-3 gap-gutter-xs p-1 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
      >
        <button
          v-for="item in modes"
          :key="item.value"
          type="button"
          role="tab"
          :aria-selected="mode === item.value"
          class="h-8 inline-flex items-center justify-center gap-gutter-xs rounded-sm font-label text-label-md transition-colors"
          :class="
            mode === item.value
              ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high'
          "
          @click="mode = item.value"
        >
          <component :is="item.icon" class="w-3.5 h-3.5" />
          <span>{{ item.label }}</span>
        </button>
      </div>

      <div
        v-if="formError"
        role="alert"
        class="px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        {{ formError }}
      </div>

      <form class="flex flex-col gap-gutter-md" @submit.prevent="handleSubmit">
        <template v-if="mode !== 'transfer'">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="advanced-account" :class="labelClass">Conta</label>
              <select id="advanced-account" v-model="form.accountId" :class="controlClass">
                <option value="" disabled>Selecione uma conta</option>
                <option v-for="account in store.accounts" :key="account.id" :value="account.id">
                  {{ account.name }}
                </option>
              </select>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <label for="advanced-date" :class="labelClass">Data</label>
              <input
                id="advanced-date"
                v-model="form.occurredAt"
                type="date"
                :class="monoControlClass"
              />
            </div>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label for="advanced-description" :class="labelClass">Descrição / Notas</label>
            <textarea
              id="advanced-description"
              v-model="form.description"
              rows="2"
              placeholder="Ex: Cooper Supermercado — compras da semana"
              :class="[controlClass, 'h-auto py-gutter-sm resize-y']"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="advanced-category" :class="labelClass">Categoria</label>
              <select id="advanced-category" v-model="form.categoryId" :class="controlClass">
                <option value="">Sem categoria</option>
                <option v-for="category in store.categories" :key="category.id" :value="category.id">
                  {{ category.name }}
                </option>
              </select>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <label for="advanced-amount" :class="labelClass">{{ amountLabel }}</label>
              <input
                id="advanced-amount"
                v-model="form.amountText"
                type="text"
                inputmode="decimal"
                :placeholder="amountPlaceholder"
                :class="monoControlClass"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="advanced-status" :class="labelClass">Status</label>
              <select id="advanced-status" v-model="form.status" :class="controlClass">
                <option value="CLEARED">Compensado</option>
                <option value="PENDING">Pendente</option>
              </select>
            </div>
            <div v-if="mode === 'installment'" class="flex flex-col gap-gutter-xs">
              <label for="advanced-installments" :class="labelClass">Número de parcelas</label>
              <input
                id="advanced-installments"
                v-model.number="form.installmentCount"
                type="number"
                min="2"
                step="1"
                :class="monoControlClass"
              />
            </div>
          </div>

          <div v-if="mode === 'installment'" class="flex items-start gap-gutter-sm">
            <CalendarDays class="w-4 h-4 mt-0.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
            <p :class="hintClass">
              O valor acima é o total da compra. O valor de cada parcela é calculado em centavos e as
              datas seguem o fechamento do cartão, quando configurado.
            </p>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label for="advanced-attachment" :class="[labelClass, 'inline-flex items-center gap-gutter-xs']">
              <Paperclip class="w-3.5 h-3.5" />
              <span>Referência de anexo (URL ou caminho local)</span>
            </label>
            <input
              id="advanced-attachment"
              v-model="form.attachmentRef"
              type="text"
              maxlength="2048"
              placeholder="https://… ou /documentos/comprovante.pdf"
              :class="controlClass"
            />
          </div>
        </template>

        <template v-else>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="transfer-from" :class="labelClass">Conta de origem</label>
              <select id="transfer-from" v-model="form.fromAccountId" :class="controlClass">
                <option value="" disabled>Selecione</option>
                <option v-for="account in store.accounts" :key="account.id" :value="account.id">
                  {{ account.name }}
                </option>
              </select>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <label for="transfer-to" :class="labelClass">Conta de destino</label>
              <select id="transfer-to" v-model="form.toAccountId" :class="controlClass">
                <option value="" disabled>Selecione</option>
                <option v-for="account in store.accounts" :key="account.id" :value="account.id">
                  {{ account.name }}
                </option>
              </select>
            </div>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <label for="transfer-description" :class="labelClass">Descrição / Notas</label>
            <textarea
              id="transfer-description"
              v-model="form.description"
              rows="2"
              placeholder="Ex: Reserva de Emergência — aporte mensal"
              :class="[controlClass, 'h-auto py-gutter-sm resize-y']"
            />
            <span :class="hintClass">Opcional. Se ficar vazio, usamos “Transferência entre contas”.</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <label for="transfer-amount" :class="labelClass">{{ amountLabel }}</label>
              <input
                id="transfer-amount"
                v-model="form.amountText"
                type="text"
                inputmode="decimal"
                :placeholder="amountPlaceholder"
                :class="monoControlClass"
              />
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <label for="transfer-date" :class="labelClass">Data</label>
              <input
                id="transfer-date"
                v-model="form.occurredAt"
                type="date"
                :class="monoControlClass"
              />
            </div>
          </div>

          <div class="flex items-start gap-gutter-sm">
            <ArrowRightLeft class="w-4 h-4 mt-0.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
            <p :class="hintClass">
              As duas pernas são criadas na mesma transação. O saldo diminui na origem, aumenta no
              destino e o seu patrimônio líquido não muda.
            </p>
          </div>
        </template>

        <footer class="flex items-center justify-end gap-gutter-sm pt-gutter-sm">
          <UiButton variant="secondary" :disabled="submitting" @click="emit('close')">Cancelar</UiButton>
          <UiButton variant="primary" type="submit" :disabled="submitting">
            {{ submitting ? 'Salvando…' : mode === 'transfer' ? 'Transferir' : mode === 'installment' ? 'Criar parcelamento' : 'Registrar lançamento' }}
          </UiButton>
        </footer>
      </form>
    </div>
  </UiDialog>
</template>
