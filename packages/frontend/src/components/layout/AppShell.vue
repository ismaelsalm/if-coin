<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import {
  LayoutDashboard,
  Landmark,
  Table2,
  PiggyBank,
  TrendingUp,
  Package,
  Settings,
  ChevronsUpDown,
  Check,
  Terminal,
  Moon,
  Sun,
} from 'lucide-vue-next';
import { api, type ParsedCliPreview } from '@/lib/api';
import { formatCents } from '@/lib/utils';
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();
const route = useRoute();

const dropdownOpen = ref(false);
const quickInput = ref('');
const quickToast = ref<string | null>(null);
const quickInputEl = ref<HTMLInputElement | null>(null);
const quickPreview = ref<ParsedCliPreview | null>(null);
const quickPreviewOpen = ref(false);
const quickPreviewLoading = ref(false);
const quickError = ref<string | null>(null);
const quickSubmitting = ref(false);

let previewTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let previewSequence = 0;

const navItems = [
  { to: '/', label: 'Painel', icon: LayoutDashboard },
  { to: '/accounts', label: 'Contas', icon: Landmark },
  { to: '/ledger', label: 'Livro-Razão (Planilha)', icon: Table2 },
  { to: '/envelopes', label: 'Orçamentos e Envelopes', icon: PiggyBank },
  { to: '/projection', label: 'Projeção', icon: TrendingUp },
  { to: '/inventory', label: 'Inventário', icon: Package },
  { to: '/settings', label: 'Configurações', icon: Settings },
];

const pageTitle = computed(() => {
  const match = navItems.find((item) => item.to === route.path);
  return match?.label ?? 'if-coin';
});

function workspaceTypeLabel(isShared: boolean, name: string) {
  if (!isShared) return 'Pessoal';
  if (name.toLowerCase().includes('venture')) return 'Empresarial';
  return 'Compartilhado';
}

function selectWorkspace(id: string) {
  dropdownOpen.value = false;
  store.switchWorkspace(id);
}

function onQuickInput() {
  quickToast.value = null;
  quickError.value = null;
  previewSequence += 1;
  if (previewTimer) clearTimeout(previewTimer);

  const command = quickInput.value.trim();
  if (!command) {
    quickPreview.value = null;
    quickPreviewOpen.value = false;
    quickPreviewLoading.value = false;
    return;
  }

  quickPreviewOpen.value = true;
  quickPreviewLoading.value = true;
  const sequence = previewSequence;
  previewTimer = setTimeout(async () => {
    const workspaceId = store.activeWorkspace?.id;
    if (!workspaceId) {
      quickPreview.value = null;
      quickPreviewLoading.value = false;
      quickError.value = 'Selecione um espaço de trabalho primeiro.';
      return;
    }
    try {
      const result = await api.previewCli(workspaceId, command);
      if (sequence !== previewSequence) return;
      quickPreview.value = result;
      quickError.value = null;
    } catch (err) {
      if (sequence !== previewSequence) return;
      quickPreview.value = null;
      quickError.value = (err as Error).message;
    } finally {
      if (sequence === previewSequence) quickPreviewLoading.value = false;
    }
  }, 240);
}

async function handleQuickSubmit() {
  const val = quickInput.value.trim();
  if (!val || quickSubmitting.value) return;
  quickSubmitting.value = true;
  quickError.value = null;
  quickPreviewLoading.value = false;
  previewSequence += 1;
  if (previewTimer) clearTimeout(previewTimer);

  try {
    const result = await store.runCli(val);
    if ('transferGroupId' in result) {
      quickToast.value = 'Transferência registrada • saldos atualizados';
    } else if (result.installmentPlan) {
      quickToast.value = `${result.installmentPlan.installmentCount} parcelas de "${result.installmentPlan.description}" registradas • saldo atualizado`;
    } else {
      quickToast.value = `Lançamento "${result.entries[0]?.description ?? val}" registrado • saldo atualizado`;
    }
    quickInput.value = '';
    quickPreview.value = null;
    quickPreviewOpen.value = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      quickToast.value = null;
    }, 4500);
  } catch (err) {
    quickError.value = (err as Error).message;
    quickPreviewOpen.value = true;
  } finally {
    quickSubmitting.value = false;
  }
}

function previewValue(preview: ParsedCliPreview): string {
  const currency = store.activeWorkspace?.currency ?? 'BRL';
  const cents =
    preview.kind === 'INSTALLMENT'
      ? preview.perInstallmentCents ?? 0
      : preview.amountCents ?? 0;
  return cents > 0 ? `+${formatCents(cents, currency)}` : formatCents(cents, currency);
}

function previewAccount(preview: ParsedCliPreview): string {
  if (preview.kind === 'TRANSFER') {
    return `${preview.fromAccountName ?? '?'} → ${preview.toAccountName ?? '?'}`;
  }
  return preview.accountName ?? '—';
}

function previewCategory(preview: ParsedCliPreview): string {
  if (preview.kind === 'TRANSFER') return '—';
  if (preview.categoryName) return preview.categoryName;
  if (preview.categoryAlias) return `#${preview.categoryAlias}`;
  return 'Sem categoria';
}

function onGlobalKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    quickInputEl.value?.focus();
    quickInputEl.value?.select();
    if (quickInput.value.trim()) quickPreviewOpen.value = true;
  }
}

function onDocClick() {
  dropdownOpen.value = false;
  quickPreviewOpen.value = false;
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeydown);
  document.addEventListener('click', onDocClick);
});

onUnmounted(() => {
  document.removeEventListener('keydown', onGlobalKeydown);
  document.removeEventListener('click', onDocClick);
  if (previewTimer) clearTimeout(previewTimer);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <div class="min-h-screen flex bg-light-background dark:bg-dark-background">
    <!-- Fixed Left Sidebar (240px = w-60) -->
    <aside
      class="w-60 shrink-0 min-h-screen border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-col justify-between"
    >
      <div class="flex flex-col">
        <!-- Brand -->
        <div
          class="h-14 px-gutter-lg flex items-center gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
          <img
            src="/favicon.svg"
            alt=""
            aria-hidden="true"
            class="w-7 h-7 shrink-0"
          />
          <span
            class="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface tracking-tight"
          >
            if-coin
          </span>
        </div>

        <!-- Workspace Switcher -->
        <div
          class="p-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant relative"
          @click.stop
        >
          <button
            type="button"
            aria-haspopup="listbox"
            :aria-expanded="dropdownOpen"
            class="w-full flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-left transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
            @click="dropdownOpen = !dropdownOpen"
          >
            <div class="flex flex-col min-w-0">
              <span
                class="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate"
              >
                {{
                  store.activeWorkspace?.name ??
                  (store.loading ? 'Carregando...' : 'Nenhum espaço')
                }}
              </span>
              <span
                class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {{
                  store.activeWorkspace
                    ? workspaceTypeLabel(store.activeWorkspace.isShared, store.activeWorkspace.name)
                    : store.loading
                      ? '...'
                      : 'Crie um em Configurações'
                }}
              </span>
            </div>
            <ChevronsUpDown
              class="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0"
            />
          </button>

          <!-- Dropdown -->
          <div
            v-if="dropdownOpen"
            role="listbox"
            aria-label="Selecionar espaço de trabalho"
            class="absolute left-gutter-md right-gutter-md top-full mt-gutter-xs z-30 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container p-gutter-xs shadow-lg"
          >
            <button
              v-for="ws in store.workspaces"
              :key="ws.id"
              type="button"
              role="option"
              :aria-selected="ws.id === store.activeWorkspace?.id"
              class="w-full flex items-center justify-between px-gutter-sm py-gutter-sm rounded-sm text-left transition-colors duration-state-change ease-state-change"
              :class="
                ws.id === store.activeWorkspace?.id
                  ? 'bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface'
                  : 'text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high'
              "
              @click="selectWorkspace(ws.id)"
            >
              <div class="flex flex-col">
                <span class="font-label text-label-md">{{ ws.name }}</span>
                <span
                  class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {{ workspaceTypeLabel(ws.isShared, ws.name) }}
                </span>
              </div>
              <Check
                v-if="ws.id === store.activeWorkspace?.id"
                class="w-4 h-4 text-light-primary dark:text-dark-primary"
              />
            </button>
            <RouterLink
              v-if="!store.loading && store.workspaces.length === 0"
              to="/settings"
              class="block px-gutter-sm py-gutter-sm rounded-sm font-label text-label-md text-light-primary dark:text-dark-primary hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
              @click="dropdownOpen = false"
            >
              Criar meu primeiro espaço
            </RouterLink>
          </div>
        </div>

        <!-- Primary Navigation -->
        <nav aria-label="Navegação principal" class="p-gutter-md flex flex-col gap-gutter-xs">
          <RouterLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="flex items-center gap-gutter-md px-gutter-md py-gutter-sm rounded transition-colors duration-state-change ease-state-change"
            :class="
              route.path === item.to
                ? 'bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface'
                : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface'
            "
          >
            <component
              :is="item.icon"
              class="w-4 h-4 shrink-0"
              :class="route.path === item.to ? 'text-light-primary dark:text-dark-primary' : ''"
            />
            <span class="font-label text-label-lg truncate">{{ item.label }}</span>
          </RouterLink>
        </nav>
      </div>

      <!-- Sidebar Footer -->
      <div
        class="p-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between"
      >
        <div class="flex items-center gap-gutter-sm">
          <span
            role="status"
            aria-label="Razão sincronizado"
            class="inline-block w-2 h-2 rounded-full bg-light-primary dark:bg-dark-primary"
          />
          <span
            class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {{ store.activeWorkspace?.currency ?? 'BRL' }} • Partida dobrada
          </span>
        </div>
        <span
          class="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums"
        >
          Dez 2026
        </span>
      </div>
    </aside>

    <!-- Main Column -->
    <div class="flex-1 min-w-0 flex flex-col">
      <!-- Top Header -->
      <header
        class="h-14 sticky top-0 z-20 px-gutter-xl border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface grid grid-cols-12 items-center gap-gutter-lg"
      >
        <div class="col-span-3 flex items-center gap-gutter-sm">
          <h1 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
            {{ pageTitle }}
          </h1>
        </div>

        <!-- Quick Command Bar (CMD+K) -->
        <div class="col-span-6 flex justify-center">
          <div class="w-full max-w-xl relative" @click.stop>
            <form class="relative flex items-center" @submit.prevent="handleQuickSubmit">
              <Terminal
                class="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-gutter-md pointer-events-none"
              />
              <input
                ref="quickInputEl"
                v-model="quickInput"
                type="text"
                aria-label="Comando de entrada rápida"
                autocomplete="off"
                placeholder="Entrada rápida: 100x3 Cooper @cartao #supermercado  (Cmd+K)"
                class="w-full h-9 pl-9 pr-14 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant font-mono text-mono-sm focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary transition-colors duration-state-change ease-state-change"
                @input="onQuickInput"
                @focus="quickPreviewOpen = Boolean(quickInput.trim())"
                @keydown.escape="quickPreviewOpen = false; quickInputEl?.blur()"
              />
              <kbd
                class="absolute right-gutter-sm px-gutter-xs py-0.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-mono-sm pointer-events-none"
              >
                ⌘K
              </kbd>
            </form>

            <!-- Live parsed preview -->
            <div
              v-if="quickPreviewOpen"
              class="absolute top-full left-0 right-0 mt-gutter-xs z-50 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container shadow-lg overflow-hidden"
            >
              <div
                v-if="quickPreviewLoading"
                class="px-gutter-md py-gutter-md flex items-center gap-gutter-sm font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                <LoaderCircle class="w-3.5 h-3.5 animate-spin" />
                <span>Interpretando comando…</span>
              </div>
              <div
                v-else-if="quickError"
                role="alert"
                class="px-gutter-md py-gutter-sm bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
              >
                {{ quickError }}
              </div>
              <template v-else-if="quickPreview">
                <div class="grid grid-cols-[72px_52px_minmax(0,1.5fr)_minmax(0,1.15fr)_minmax(0,0.9fr)] gap-x-gutter-md px-gutter-md py-gutter-sm">
                  <div class="min-w-0">
                    <div class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Valor</div>
                    <div
                      class="mt-0.5 font-mono text-mono-sm tabular-nums whitespace-nowrap"
                      :class="
                        (quickPreview.kind === 'INSTALLMENT' ? quickPreview.perInstallmentCents : quickPreview.amountCents) ?? 0
                          ? ((quickPreview.kind === 'INSTALLMENT' ? quickPreview.perInstallmentCents : quickPreview.amountCents) ?? 0) > 0
                            ? 'text-light-primary dark:text-dark-primary'
                            : 'text-light-error dark:text-dark-error'
                          : 'text-light-on-surface dark:text-dark-on-surface'
                      "
                    >
                      {{ previewValue(quickPreview) }}
                    </div>
                  </div>
                  <div class="min-w-0">
                    <div class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Parcelas</div>
                    <div class="mt-0.5 font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface tabular-nums whitespace-nowrap">
                      {{ quickPreview.kind === 'INSTALLMENT' ? `${quickPreview.installmentCount}x` : '1' }}
                    </div>
                  </div>
                  <div class="min-w-0">
                    <div class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Conta</div>
                    <div class="mt-0.5 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface truncate" :title="previewAccount(quickPreview)">
                      {{ previewAccount(quickPreview) }}
                    </div>
                  </div>
                  <div class="min-w-0">
                    <div class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Categoria</div>
                    <div class="mt-0.5 font-body text-body-sm text-light-on-surface dark:text-dark-on-surface truncate" :title="previewCategory(quickPreview)">
                      {{ previewCategory(quickPreview) }}
                    </div>
                  </div>
                  <div class="min-w-0">
                    <div class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Descrição</div>
                    <div class="mt-0.5 font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate" :title="quickPreview.description">
                      {{ quickPreview.description }}
                    </div>
                  </div>
                </div>
                <div class="px-gutter-md py-gutter-xs border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-between gap-gutter-sm">
                  <span class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {{ quickPreview.type === 'INCOME' ? 'Entrada' : quickPreview.type === 'TRANSFER' ? 'Transferência interna' : 'Saída' }}
                    <template v-if="quickPreview.kind === 'INSTALLMENT'"> • total {{ formatCents(quickPreview.totalCents ?? 0, store.activeWorkspace?.currency ?? 'BRL') }}</template>
                  </span>
                  <span class="font-mono text-mono-sm text-light-primary dark:text-dark-primary whitespace-nowrap">
                    Enter para registrar ↵
                  </span>
                </div>
              </template>
              <div
                v-else
                class="px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Continue digitando o comando ou pressione Esc para fechar.
              </div>
            </div>
          </div>
        </div>

        <!-- Workspace Badge & Theme Toggle -->
        <div class="col-span-3 flex items-center justify-end gap-gutter-sm">
          <span
            v-if="store.activeWorkspace"
            role="status"
            class="hidden sm:inline-flex items-center gap-gutter-xs px-gutter-sm py-1 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface font-label text-label-sm"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-light-primary dark:bg-dark-primary" />
            <span>
              {{ store.activeWorkspace.name }} ({{
                workspaceTypeLabel(store.activeWorkspace.isShared, store.activeWorkspace.name)
              }})
            </span>
          </span>

          <button
            type="button"
            aria-label="Alternar modo claro ou escuro"
            class="inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
            @click="store.toggleTheme"
          >
            <Sun v-if="store.darkMode" class="w-4 h-4" />
            <Moon v-else class="w-4 h-4" />
          </button>
        </div>
      </header>

      <!-- Feedback banners -->
      <div
        v-if="quickToast"
        class="mx-gutter-xl mt-gutter-md px-gutter-md py-gutter-sm rounded border border-light-primary dark:border-dark-primary bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container font-mono text-mono-sm"
      >
        {{ quickToast }}
      </div>
      <div
        v-if="store.error"
        class="mx-gutter-xl mt-gutter-md px-gutter-md py-gutter-sm rounded border border-light-error dark:border-dark-error bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container font-body text-body-sm"
      >
        Erro: {{ store.error }}
      </div>

      <!-- Main Workspace Slot -->
      <main class="flex-1 p-gutter-xl max-w-7xl w-full mx-auto flex flex-col gap-section">
        <slot />
      </main>
    </div>
  </div>
</template>
