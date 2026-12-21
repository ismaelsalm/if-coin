import { createRouter, createWebHistory } from 'vue-router';
import DashboardView from '@/views/DashboardView.vue';
import AccountsView from '@/views/AccountsView.vue';
import EnvelopesView from '@/views/EnvelopesView.vue';
import SettingsView from '@/views/SettingsView.vue';
import PlaceholderView from '@/views/PlaceholderView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: DashboardView },
    { path: '/accounts', component: AccountsView },
    { path: '/envelopes', component: EnvelopesView },
    { path: '/settings', component: SettingsView },
    {
      path: '/ledger',
      component: PlaceholderView,
      props: {
        title: 'Livro-Razão (Planilha & Entrada Rápida)',
        milestone: 'Marco 2',
        description:
          'Planilha de alta densidade navegável por teclado (Tab/Enter), barra CLI 100x3 e motor de parcelamentos agrupados — próximo marco após validação da base.',
      },
    },
    {
      path: '/projection',
      component: PlaceholderView,
      props: {
        title: 'Simulador de Projeção e Autonomia',
        milestone: 'Marco 3',
        description:
          'Relatório editável mês a mês com cálculo de meses até o vermelho, simulações "+R$ 400/mês" e choques de gasto único.',
      },
    },
    {
      path: '/inventory',
      component: PlaceholderView,
      props: {
        title: 'Inventário de Bens e Garantias',
        milestone: 'Marco 4',
        description:
          'Catálogo de patrimônio vinculado às parcelas do cartão, status Quitados vs Em Pagamento e links/caminhos para notas fiscais.',
      },
    },
  ],
});
