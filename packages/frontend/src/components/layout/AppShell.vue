<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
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
import { useFinanceStore } from '@/stores/finance';

const store = useFinanceStore();
const route = useRoute();
const router = useRouter();

const dropdownOpen = ref(false);
const quickInput = ref('');
const quickToast = ref<string | null>(null);
const quickInputEl = ref<HTMLInputElement | null>(null);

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

function handleQuickSubmit() {
  const val = quickInput.value.trim();
  if (!val) return;
  quickToast.value = `Entrada rápida (M2): "${val}" — abrindo Livro-Razão`;
  quickInput.value = '';
  router.push('/ledger');
  setTimeout(() => {
    quickToast.value = null;
  }, 3500);
}

function onGlobalKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    quickInputEl.value?.focus();
  }
}

function onDocClick() {
  dropdownOpen.value = false;
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeydown);
  document.addEventListener('click', onDocClick);
});

onUnmounted(() => {
  document.removeEventListener('keydown', onGlobalKeydown);
  document.removeEventListener('click', onDocClick);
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
          class="h-14 px-gutter-lg flex items-center border-b border-light-outline-variant dark:border-dark-outline-variant"
        >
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
                {{ store.activeWorkspace?.name ?? 'Carregando...' }}
              </span>
              <span
                class="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {{
                  store.activeWorkspace
                    ? workspaceTypeLabel(store.activeWorkspace.isShared, store.activeWorkspace.name)
                    : '...'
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
          <form class="w-full max-w-xl relative flex items-center" @submit.prevent="handleQuickSubmit">
            <Terminal
              class="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-gutter-md pointer-events-none"
            />
            <input
              ref="quickInputEl"
              v-model="quickInput"
              type="text"
              aria-label="Comando de entrada rápida"
              placeholder="Entrada rápida: 100x3 Cooper @cartao #supermercado  (Cmd+K)"
              class="w-full h-9 pl-9 pr-14 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant font-mono text-mono-sm focus:outline-none focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary transition-colors duration-state-change ease-state-change"
            />
            <kbd
              class="absolute right-gutter-sm px-gutter-xs py-0.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono text-mono-sm pointer-events-none"
            >
              ⌘K
            </kbd>
          </form>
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
